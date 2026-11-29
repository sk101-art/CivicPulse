# WhatsApp Business Templates (Meta Cloud API)

Note: Production WhatsApp messaging is blocked on Meta Business Verification (requires company registration documents). Until then, `WHATSAPP_ENABLED=false` by default and only Meta Cloud API test-mode numbers can receive messages.

## 1. `civicpulse_issue_update` (Utility · `en`)
- **Body:** `CivicPulse update for {{1}}: {{2}}. View details at {{3}}.`
- **Variables:**
  - `{{1}}`: Issue category / ID (e.g. `pothole`)
  - `{{2}}`: Status message (e.g. `Field crew arrived on site`)
  - `{{3}}`: Public issue URL

## 2. `civicpulse_verify_request` (Utility · `en`)
- **Body:** `CivicPulse: Crew says the {{1}} repair is fixed. Please check and verify on site: {{2}}.`
- **Variables:**
  - `{{1}}`: Issue category
  - `{{2}}`: Citizen audit URL

## 3. `civicpulse_crew_assigned` (Utility · `en`)
- **Body:** `CivicPulse Crew: New {{1}} job assigned. {{2}} Open crew portal: {{3}}.`
- **Variables:**
  - `{{1}}`: Issue category
  - `{{2}}`: Planned visit note
  - `{{3}}`: Crew portal URL
