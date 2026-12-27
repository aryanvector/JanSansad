# JanSansad on Vercel

The cloud build uses the same BGE model and Qdrant collections as local search. Its slim runtime supports Gemini. The model is downloaded on cold start at a pinned revision and checked against its SHA-256 digest. The historical SQLite database is loaded into memory. Bills, debates, profile snapshots and metadata come from the local generated catalogues directory, intentionally excluded from Git. Keep that folder backed up.

Use the existing Windows checkout with the generated snapshots. From the repository root, run the following in PowerShell. Use a fresh staging folder each time.

    $stage = Join-Path $env:TEMP ("jan-release-" + [guid]::NewGuid())
    python deploy/vercel/stage.py $stage
    Set-Location $stage
    vercel.cmd link --project jan-sansad --yes
    vercel.cmd deploy

Test the preview. To release the same staged files, run `vercel.cmd deploy --prod` there. Never copy a local .env file. The linked project needs QDRANT_URL, read-only QDRANT_API_KEY and GEMINI_API_KEY in production and preview. The import key is unnecessary. The root vercel.json disables automatic Git deployments from main because the repository excludes the generated snapshots. Release from the staged directory. Keep this safeguard until the build can retrieve the full data bundle.

For a smoke test, search Kavach, use Ask AI, open a citation, try Rajya Sabha agriculture and both Houses debates, then open a bill PDF and a Union minister profile. Check historical counts separately from the vector passage counts.
