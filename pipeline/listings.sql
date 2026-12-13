-- Only the discovery worker can append verified SEC identities.
CREATE TABLE IF NOT EXISTS stockatlas.issuers (
    cik text PRIMARY KEY CHECK (cik ~ '^[1-9][0-9]{0,9}$'),
    ticker text UNIQUE NOT NULL CHECK (ticker ~ '^[A-Z]{1,5}([.][AB])?$'),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
    exchange text NOT NULL,
    sic_code text NOT NULL CHECK (sic_code ~ '^[1-9][0-9]{0,3}$'),
    sic text NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    added_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON stockatlas.issuers TO atlas_reader, atlas_ingest;
GRANT INSERT (cik,ticker,name,exchange,sic_code,sic) ON stockatlas.issuers TO atlas_ingest;
