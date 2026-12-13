"""Graph endpoints backed by the same issuer and filing index as research."""

from flask import abort, jsonify, send_from_directory


def register(app, atlas):
    by_cik = {c["cik"]: t for t, c in atlas.companies.items()}
    rows = [
        dict(
            {k: v for k, v in c.items() if k not in ("filings", "logo")},
            explorer=t,
            aliases=c["aliases"].split(),
        )
        for t, c in atlas.companies.items()
    ]

    @app.get("/network")
    def network():
        return send_from_directory(app.static_folder, "network.html")

    @app.get("/api/network")
    def market_data():
        return jsonify(companies=rows, **atlas.market)

    @app.get("/api/network/<cik>")
    def market_evidence(cik):
        if cik not in by_cik:
            abort(404)
        return jsonify(atlas.evidence[by_cik[cik]])
