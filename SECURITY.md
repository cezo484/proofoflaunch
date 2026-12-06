# Security notes

- No wallet connection, no signatures, no private keys, no backend.
- The only network calls are read-only JSON-RPC requests to the RPC endpoint the user selects or enters.
- User input is rendered through textContent for card fields; the flags list uses fixed internal strings.
- Scores reflect disclosures, not verified safety. The UI and proof JSON state this plainly.
- Known limit: a malicious RPC endpoint could return false metadata. The custom RPC field is user-controlled; presets use public endpoints.
