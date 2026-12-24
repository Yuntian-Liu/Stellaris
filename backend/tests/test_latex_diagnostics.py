import asyncio

from fastapi.testclient import TestClient

from auth.utils import _latex_error_rate
from diagnostics import LOG_BUFFER, build_diagnostics
from main import app


def test_latex_error_is_logged_and_exported_without_formula_source():
    _latex_error_rate.clear()
    LOG_BUFFER.clear()
    source = r"a \notacommand b"
    with TestClient(app) as client:
        response = client.post("/api/diagnostics/latex-error", json={
            "error": "KaTeX parse error: Undefined control sequence: \\notacommand",
            "formula_length": len(source),
            "display_mode": False,
        })
    assert response.status_code == 200
    assert response.json() == {"ok": True}

    diagnostic = asyncio.run(build_diagnostics(999999, app.version, {}))
    matching = [l for l in diagnostic["latex_errors"] if "[LaTeX]" in l["msg"]]
    assert matching
    assert "Undefined control sequence" in matching[-1]["msg"]
    assert f"formula_length={len(source)}" in matching[-1]["msg"]
    assert source not in matching[-1]["msg"]


def test_latex_error_report_rate_limit():
    _latex_error_rate.clear()
    payload = {
        "error": "KaTeX parse error",
        "formula_length": 3,
        "display_mode": True,
    }
    with TestClient(app) as client:
        for _ in range(12):
            assert client.post("/api/diagnostics/latex-error", json=payload).status_code == 200
        assert client.post("/api/diagnostics/latex-error", json=payload).status_code == 429
