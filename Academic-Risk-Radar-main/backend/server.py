import os
import time
import logging
from collections import defaultdict, deque
from fastapi import FastAPI, APIRouter, Request
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from pydantic import ValidationError
from starlette.middleware.cors import CORSMiddleware
from core import client
import routes_auth
import routes_crud
import routes_alerts
import routes_analytics
import routes_imports
import routes_settings
from seed import ensure_indexes, seed

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("riskradar")

app = FastAPI(title="Academic Risk Radar API", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)

api = APIRouter(prefix="/api")


@api.get("/health", tags=["meta"])
async def health():
    return {"status": "ok"}


for r in (routes_auth.router, routes_crud.router, routes_alerts.router, routes_analytics.router, routes_imports.router, routes_settings.router):
    api.include_router(r)
app.include_router(api)

_hits = defaultdict(deque)
RATE = int(os.environ["RATE_LIMIT_PER_MINUTE"])
AUTH_RATE = 60


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    ip = routes_auth.client_ip(request)
    path = request.url.path
    sensitive = path.startswith("/api/auth/login") or path.startswith("/api/auth/forgot") or path.startswith("/api/auth/reset")
    key, limit = (f"auth:{ip}", AUTH_RATE) if sensitive else (ip, RATE)
    now = time.time()
    q = _hits[key]
    while q and q[0] < now - 60:
        q.popleft()
    if len(q) >= limit:
        return JSONResponse({"detail": "Too many requests. Please slow down."}, status_code=429)
    q.append(now)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    errors = [{"field": ".".join(str(x) for x in e["loc"][1:]), "msg": e["msg"].replace("Value error, ", "")} for e in exc.errors()]
    return JSONResponse({"detail": "; ".join(f"{e['field']}: {e['msg']}" if e["field"] else e["msg"] for e in errors), "errors": errors}, status_code=422)


@app.exception_handler(ValidationError)
async def model_validation_handler(request: Request, exc: ValidationError):
    errors = [{"field": ".".join(str(x) for x in e["loc"]), "msg": e["msg"].replace("Value error, ", "")} for e in exc.errors()]
    return JSONResponse({"detail": "; ".join(f"{e['field']}: {e['msg']}" if e["field"] else e["msg"] for e in errors), "errors": errors}, status_code=422)


@app.exception_handler(StarletteHTTPException)
async def http_handler(request: Request, exc: StarletteHTTPException):
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    logger.exception("Unhandled error")
    return JSONResponse({"detail": "An unexpected error occurred. Please try again."}, status_code=500)


app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=[o for o in os.environ["CORS_ORIGINS"].split(",") if o and o != "*"],
    allow_origin_regex=".*" if os.environ["CORS_ORIGINS"] == "*" else None,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def startup():
    await ensure_indexes()
    if os.environ["SEED_DEMO_DATA"] == "true":
        await seed()


@app.on_event("shutdown")
async def shutdown():
    client.close()
