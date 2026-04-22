//! RPC Server implementation with archive mode support.
//!
//! ## Historical Query Flow (Archive Mode)
//!
//! When `set_block_height` is included as the first call in a JSON-RPC batch:
//!
//! 1. **Extraction**: Parse the batch and extract `set_block_height` parameter.
//! 2. **Validation**: Verify archive mode is enabled and height <= tip.
//! 3. **Compatibility Check**: Ensure all methods in the batch are height-aware.
//! 4. **Context Propagation**: Execute remaining calls within `with_query_height()`,
//!    which sets a task-local variable accessible by RPC handlers.
//! 5. **Response**: Return success for `set_block_height` plus results from other calls.
//!
//! Without `set_block_height`, batches process normally via streaming.

use crate::context::with_query_height;
use crate::height_aware::{MethodCompatibility, check_compatibility, compatible_methods_list};
use crate::IoHandler;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Extension, Router};
use axum_streams::StreamBodyAs;
use ckb_app_config::RpcConfig;
use ckb_async_runtime::Handle;
use ckb_error::AnyError;
use ckb_logger::info;
use ckb_shared::shared::Shared;

use axum::{Json, body::Bytes, http::StatusCode, response::Response};

use ckb_types::core::BlockNumber;
use jsonrpc_core::{Call, MetaIoHandler, Metadata, Params, Request};

use ckb_stop_handler::{CancellationToken, new_tokio_exit_rx};
use futures_util::{StreamExt, stream};
use jsonrpc_core::Error;
use jsonrpc_core::types::Response as RpcResponse;
use jsonrpc_core::types::error::ErrorCode;

use futures_util::{SinkExt, TryStreamExt};
use jsonrpc_utils::axum_utils::handle_jsonrpc_ws;
use jsonrpc_utils::pub_sub::Session;
use jsonrpc_utils::stream::{StreamMsg, StreamServerConfig, serve_stream_sink};
use std::net::{SocketAddr, ToSocketAddrs};
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio_util::codec::{FramedRead, FramedWrite, LinesCodec, LinesCodecError};
use tower_http::cors::CorsLayer;
use tower_http::timeout::TimeoutLayer;

static JSONRPC_BATCH_LIMIT: OnceLock<usize> = OnceLock::new();

#[doc(hidden)]
#[derive(Debug)]
pub struct RpcServer {
    pub http_address: SocketAddr,
    pub tcp_address: Option<SocketAddr>,
    pub ws_address: Option<SocketAddr>,
}

impl RpcServer {
    /// Creates an RPC server.
    ///
    /// ## Parameters
    ///
    /// * `config` - RPC config options.
    /// * `io_handler` - RPC methods handler. See [ServiceBuilder](../service_builder/struct.ServiceBuilder.html).
    /// * `handler` - Tokio runtime handle.
    /// * `shared` - Shared state for historical query validation.
    pub fn new(
        config: RpcConfig,
        io_handler: IoHandler,
        handler: Handle,
        shared: Option<Shared>,
    ) -> Self {
        if let Some(jsonrpc_batch_limit) = config.rpc_batch_limit {
            let _ = JSONRPC_BATCH_LIMIT.get_or_init(|| jsonrpc_batch_limit);
        }

        let rpc = Arc::new(io_handler);

        let http_address = Self::start_server(
            &rpc,
            config.listen_address.to_owned(),
            handler.clone(),
            false,
            shared.clone(),
        )
        .inspect(|&local_addr| {
            info!("Listen HTTP RPCServer on address: {}", local_addr);
        })
        .unwrap();

        let ws_address = if let Some(addr) = config.ws_listen_address {
            let local_addr =
                Self::start_server(&rpc, addr, handler.clone(), true, shared)
                    .inspect(|&addr| {
                        info!("Listen WebSocket RPCServer on address: {}", addr);
                    });
            local_addr.ok()
        } else {
            None
        };

        let tcp_address = if let Some(addr) = config.tcp_listen_address {
            let local_addr = handler.block_on(Self::start_tcp_server(rpc, addr, handler.clone()));
            if let Ok(addr) = &local_addr {
                info!("Listen TCP RPCServer on address: {}", addr);
            };
            local_addr.ok()
        } else {
            None
        };

        Self {
            http_address,
            tcp_address,
            ws_address,
        }
    }

    fn start_server(
        rpc: &Arc<MetaIoHandler<Option<Session>>>,
        address: String,
        handler: Handle,
        enable_websocket: bool,
        shared: Option<Shared>,
    ) -> Result<SocketAddr, AnyError> {
        let stream_config = StreamServerConfig::default()
            .with_keep_alive(true)
            .with_pipeline_size(4)
            .with_shutdown(async move {
                new_tokio_exit_rx().cancelled().await;
            });

        // HTTP and WS server.
        let post_router = post(handle_jsonrpc::<Option<Session>>);
        let get_router = if enable_websocket {
            get(handle_jsonrpc_ws::<Option<Session>>)
        } else {
            get(get_error_handler)
        };
        let method_router = post_router.merge(get_router);

        let app = Router::new()
            .route("/", method_router.clone())
            .route("/{*path}", method_router)
            .route("/ping", get(ping_handler))
            .layer(Extension(Arc::clone(rpc)))
            .layer(Extension(shared))
            .layer(CorsLayer::permissive())
            // TODO: Increased from 30s to 60s for archive node historical queries.
            // Temporary until the SQL query timeout patch is integrated into the main tree.
            .layer(TimeoutLayer::new(Duration::from_secs(60)))
            .layer(Extension(stream_config));

        let (tx_addr, rx_addr) = tokio::sync::oneshot::channel::<SocketAddr>();

        handler.spawn(async move {
            let listener = tokio::net::TcpListener::bind(
                &address
                    .to_socket_addrs()
                    .expect("config listen_address parsed")
                    .next()
                    .expect("config listen_address parsed"),
            )
            .await
            .unwrap();
            let server = axum::serve(listener, app.into_make_service());

            let _ = tx_addr.send(server.local_addr().unwrap());
            let graceful = server.with_graceful_shutdown(async move {
                new_tokio_exit_rx().cancelled().await;
            });
            drop(graceful.await);
        });

        let rx_addr = handler.block_on(rx_addr)?;
        Ok(rx_addr)
    }

    async fn start_tcp_server(
        rpc: Arc<MetaIoHandler<Option<Session>>>,
        tcp_listen_address: String,
        handler: Handle,
    ) -> Result<SocketAddr, AnyError> {
        // TCP server with line delimited json codec.
        let listener = TcpListener::bind(tcp_listen_address).await?;
        let tcp_address = listener.local_addr()?;
        handler.spawn(async move {
            let codec = LinesCodec::new_with_max_length(2 * 1024 * 1024);
            let stream_config = StreamServerConfig::default()
                .with_channel_size(4)
                .with_pipeline_size(4)
                .with_shutdown(async move {
                    new_tokio_exit_rx().cancelled().await;
                });

            let exit_signal: CancellationToken = new_tokio_exit_rx();
            tokio::select! {
                _ = async {
                        while let Ok((stream, _)) = listener.accept().await {
                            let rpc = Arc::clone(&rpc);
                            let stream_config = stream_config.clone();
                            let codec = codec.clone();
                            tokio::spawn(async move {
                                let (r, w) = stream.into_split();
                                let r = FramedRead::new(r, codec.clone()).map_ok(StreamMsg::Str);
                                let w = FramedWrite::new(w, codec).with(|msg| async move {
                                    Ok::<_, LinesCodecError>(match msg {
                                        StreamMsg::Str(msg) => msg,
                                        _ => "".into(),
                                    })
                                });
                                tokio::pin!(w);
                                if let Err(err) = serve_stream_sink(&rpc, w, r, stream_config).await {
                                    info!("TCP RPCServer error: {:?}", err);
                                }
                            });
                        }
                    } => {},
                _ = exit_signal.cancelled() => {
                    info!("TCP RPCServer stopped");
                }
            }
        });
        Ok(tcp_address)
    }
}

/// used for compatible with old health endpoint
async fn ping_handler() -> impl IntoResponse {
    "pong"
}

/// used for compatible with old PRC error response for GET
async fn get_error_handler() -> impl IntoResponse {
    (
        StatusCode::METHOD_NOT_ALLOWED,
        "Used HTTP Method is not allowed. POST or OPTIONS is required",
    )
}

/// Handle JSON-RPC requests (single or batch).
///
/// For batch requests containing `set_block_height` as the first call:
/// - Extracts and validates the height parameter.
/// - Checks method compatibility with historical queries.
/// - Processes calls within `with_query_height()` context.
/// - Collects results synchronously (streaming not used for historical queries).
async fn handle_jsonrpc<T: Default + Metadata>(
    Extension(io): Extension<Arc<MetaIoHandler<T>>>,
    Extension(shared): Extension<Option<Shared>>,
    req_body: Bytes,
) -> Response {
    let make_error_response = |error| {
        Json(jsonrpc_core::Failure {
            jsonrpc: Some(jsonrpc_core::Version::V2),
            id: jsonrpc_core::Id::Null,
            error,
        })
        .into_response()
    };

    let req = match std::str::from_utf8(req_body.as_ref()) {
        Ok(req) => req,
        Err(_) => {
            return make_error_response(jsonrpc_core::Error::parse_error());
        }
    };

    let req = serde_json::from_str::<Request>(req);
    match req {
        Err(_error) => {
            let response = RpcResponse::from(
                Error::new(ErrorCode::ParseError),
                Some(jsonrpc_core::Version::V2),
            );

            serde_json::to_string(&response)
                .map(|json| {
                    (
                        [(axum::http::header::CONTENT_TYPE, "application/json")],
                        json,
                    )
                        .into_response()
                })
                .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
        Ok(request) => match request {
            Request::Single(call) => {
                let result = io.handle_call(call, T::default()).await;

                if let Some(response) = result {
                    serde_json::to_string(&response)
                        .map(|json| {
                            (
                                [(axum::http::header::CONTENT_TYPE, "application/json")],
                                json,
                            )
                                .into_response()
                        })
                        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
                } else {
                    StatusCode::NO_CONTENT.into_response()
                }
            }
            Request::Batch(calls) => {
                if let Some(batch_size) = JSONRPC_BATCH_LIMIT.get() {
                    if calls.len() > *batch_size {
                        return make_error_response(jsonrpc_core::Error::invalid_params(format!(
                            "batch size is too large, expect it less than: {}",
                            batch_size
                        )));
                    }
                }

                // Extract block height from set_block_height call if present.
                let query_height = match extract_set_block_height(&calls) {
                    Ok(height) => height,
                    Err(e) => {
                        // Invalid set_block_height params - fail entire batch.
                        return make_error_response(e);
                    }
                };

                // Validate height against tip and archive mode before processing batch.
                if let Some(height) = query_height {
                    if let Err(e) = validate_set_block_height(height, &shared) {
                        return make_error_response(e);
                    }

                    // Validate all methods in the batch are compatible with set_block_height.
                    for call in &calls {
                        if let Call::MethodCall(method_call) = call {
                            match check_compatibility(&method_call.method) {
                                MethodCompatibility::Compatible | MethodCompatibility::Utility => {
                                    // Method is allowed, continue.
                                }
                                MethodCompatibility::Deferred => {
                                    return make_error_response(jsonrpc_core::Error::invalid_params(
                                        format!(
                                            "Method '{}' is not yet compatible with set_block_height. \
                                             Compatible methods: {}",
                                            method_call.method,
                                            compatible_methods_list()
                                        ),
                                    ));
                                }
                                MethodCompatibility::Incompatible => {
                                    return make_error_response(jsonrpc_core::Error::invalid_params(
                                        format!(
                                            "Method '{}' cannot be used with set_block_height. \
                                             set_block_height is for historical queries only.",
                                            method_call.method
                                        ),
                                    ));
                                }
                            }
                        }
                    }
                }

                if query_height.is_some() {
                    // For historical queries, collect results within context scope.
                    // Streaming won't preserve task-local context after function returns.
                    let results = with_query_height(query_height, async {
                        let mut results = Vec::new();
                        for call in calls {
                            // Skip set_block_height - return success response without calling handler.
                            if let Call::MethodCall(ref method_call) = call {
                                if method_call.method == "set_block_height" {
                                    // Build a success response for set_block_height.
                                    let success_response = jsonrpc_core::Output::Success(
                                        jsonrpc_core::Success {
                                            jsonrpc: Some(jsonrpc_core::Version::V2),
                                            result: serde_json::Value::Bool(true),
                                            id: method_call.id.clone(),
                                        },
                                    );
                                    results.push(success_response);
                                    continue;
                                }
                            }
                            if let Some(response) = io.handle_call(call, T::default()).await {
                                results.push(response);
                            }
                        }
                        results
                    })
                    .await;

                    // Return collected results as JSON array.
                    serde_json::to_string(&results)
                        .map(|json| {
                            (
                                [(axum::http::header::CONTENT_TYPE, "application/json")],
                                json,
                            )
                                .into_response()
                        })
                        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
                } else {
                    // No historical context, use streaming approach.
                    let stream = stream::iter(calls)
                        .then(move |call| {
                            let io = Arc::clone(&io);
                            async move { io.handle_call(call, T::default()).await }
                        })
                        .filter_map(|response| async move { response });

                    (
                        [(axum::http::header::CONTENT_TYPE, "application/json")],
                        StreamBodyAs::json_array(stream),
                    )
                        .into_response()
                }
            }
        },
    }
}

/// Extract block height from set_block_height call in a batch request.
fn extract_set_block_height(calls: &[Call]) -> Result<Option<BlockNumber>, jsonrpc_core::Error> {
    let mut found_at: Option<usize> = None;

    // Scan all calls to find set_block_height occurrences.
    for (index, call) in calls.iter().enumerate() {
        if let Call::MethodCall(method_call) = call {
            if method_call.method == "set_block_height" {
                if found_at.is_some() {
                    // Multiple set_block_height calls found.
                    return Err(jsonrpc_core::Error::invalid_params(
                        "set_block_height can only appear once in a batch",
                    ));
                }
                found_at = Some(index);
            }
        }
    }

    // If not found, return None.
    let position = match found_at {
        None => return Ok(None),
        Some(pos) => pos,
    };

    // Validate position: must be first call.
    if position != 0 {
        return Err(jsonrpc_core::Error::invalid_params(
            "set_block_height must be the first call in a JSON-RPC batch request",
        ));
    }

    // Extract and parse the height parameter.
    if let Call::MethodCall(method_call) = &calls[0] {
        match &method_call.params {
            Params::Array(arr) if !arr.is_empty() => {
                if let Some(s) = arr[0].as_str() {
                    let s = s.strip_prefix("0x").unwrap_or(s);
                    if let Ok(height) = u64::from_str_radix(s, 16) {
                        return Ok(Some(height));
                    }
                }
            }
            _ => {}
        }
    }

    // set_block_height present but couldn't parse params.
    Err(jsonrpc_core::Error::invalid_params(
        "Invalid set_block_height parameter: expected hex string like \"0x100\"",
    ))
}

/// Validate set_block_height request (archive mode enabled, height <= tip).
fn validate_set_block_height(
    height: BlockNumber,
    shared: &Option<Shared>,
) -> Result<(), jsonrpc_core::Error> {
    let shared = match shared {
        Some(s) => s,
        None => {
            // No shared state available - cannot validate.
            // This shouldn't happen in normal operation.
            return Err(jsonrpc_core::Error::invalid_params(
                "Internal error: shared state not available for validation",
            ));
        }
    };

    // Check if archive mode is enabled.
    if !shared.store().archive_mode() {
        return Err(jsonrpc_core::Error::invalid_params(
            "Archive mode is not enabled on this node. set_block_height requires archive mode.",
        ));
    }

    // Validate block number doesn't exceed tip.
    let snapshot = shared.snapshot();
    let tip_number = snapshot.tip_header().number();
    if height > tip_number {
        return Err(jsonrpc_core::Error::invalid_params(format!(
            "Block height {} exceeds current tip {}",
            height, tip_number
        )));
    }

    Ok(())
}
