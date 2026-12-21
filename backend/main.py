import logging
import os
from uuid import UUID
from dotenv import load_dotenv

load_dotenv()
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from portal.api import router
from portal.access import router as access_router
from portal.integrations import router as inbound_router

logging.basicConfig(level=logging.INFO)
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)
app = FastAPI(title="ClinOps Organisation Platform", version="4.0.0")
origins = [
    x.strip()
    for x in os.getenv("CLINOPS_ALLOWED_ORIGINS", "http://localhost:3000").split(",")
    if x.strip()
]
if "*" in origins:
    raise RuntimeError("Configure explicit CLINOPS_ALLOWED_ORIGINS")
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "X-Hospital-Id",
        "X-Organisation-Id",
    ],
)


@app.middleware("http")
async def private_responses(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/v2/inbound/"):
        # Log only the server's route template and a validated channel UUID.
        # Never log the full URL, query token, headers, sender or report body.
        route = request.scope.get("route")
        try:
            channel = str(UUID(str(request.path_params.get("integration_id", ""))))
        except ValueError:
            channel = "invalid"
        logging.getLogger("clinops.ingress").info(
            "Callback result route=%s channel=%s method=%s status=%s",
            getattr(route, "path", "unmatched"),
            channel,
            request.method,
            response.status_code,
        )
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.exception_handler(Exception)
async def unavailable(request: Request, error: Exception):
    logging.getLogger("clinops").error(
        "API operation failed: %s %s (%s)",
        request.method,
        request.url.path,
        type(error).__name__,
    )
    return JSONResponse(
        status_code=503,
        content={
            "detail": "This operation could not be completed. Please retry or contact your hospital."
        },
    )


app.include_router(router)
app.include_router(inbound_router)
app.include_router(access_router)
# Legacy source remains for explicit migration, never mounted on the v2 API.
if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.getenv("PORT", "8000")),
        access_log=False,
    )
