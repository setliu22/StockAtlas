-- Apply as project owner. Provision logins separately so credentials never enter migrations.
CREATE SCHEMA IF NOT EXISTS stockatlas;
CREATE TABLE IF NOT EXISTS stockatlas.filings (
    accession text PRIMARY KEY CHECK (accession ~ '^[0-9]{18}$'),
    cik text NOT NULL CHECK (cik ~ '^[1-9][0-9]{0,9}$'),
    filed date NOT NULL,
    payload jsonb NOT NULL,
    origin text NOT NULL DEFAULT 'sec' CHECK (origin IN ('mirror', 'sec')),
    seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    ingested_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((payload->>'cik' = cik AND (payload->>'date')::date = filed
        AND split_part(payload->>'url', '/', 8) = accession
        AND jsonb_typeof(payload->'links') = 'array'
        AND jsonb_typeof(payload->'passages') = 'array') IS TRUE)
);
CREATE INDEX IF NOT EXISTS filings_by_issuer ON stockatlas.filings (cik, filed DESC);
GRANT USAGE ON SCHEMA stockatlas TO atlas_reader, atlas_ingest;
GRANT SELECT ON stockatlas.filings TO atlas_reader;
GRANT SELECT (accession, cik, filed), INSERT (accession, cik, filed, payload)
    ON stockatlas.filings TO atlas_ingest;
