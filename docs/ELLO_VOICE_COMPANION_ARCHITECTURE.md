# SwiftLoan Voice Companion — Architecture (Ruby + Ello)

**A client-facing overview of how SwiftLoan's in-app voice assistant ("Ruby") works end to end** — from the microphone on the customer's phone, to the Ello voice engine in the cloud, and back to the SwiftLoan app where Ruby actually *operates the screen for the customer*: scrolling, filling the form, navigating, and talking the customer through their loan.

> Ruby is a **hands-free co-pilot inside the app**, not a chatbot. The customer speaks naturally ("I want a loan of two lakhs"), and Ruby fills the application, finds and compares offers, and keeps the customer informed — all by voice, while the customer watches it happen on screen.

---

## 1. The big picture

Four pieces work together. The **mobile app** captures voice and runs the screen; the **Ello voice engine** (cloud) does the listening, thinking and talking; **Gemini Live** is the real-time speech+reasoning model inside Ello; and the **SwiftLoan backend** serves the real loan data. Ruby never calls the backend directly — she *operates the app*, and the app's normal flows call the backend, exactly as if a person were tapping.

```mermaid
flowchart LR
  subgraph Phone["📱 Customer's phone — SwiftLoan app"]
    MIC["🎙️ Microphone\n(native VoiceAudioModule)"]
    SPK["🔊 Speaker + Ruby avatar\n(talking animation)"]
    AGENT["Voice Companion\n(ElloAgent)"]
    SCREEN["App screens\n(forms, offers, navigation)"]
    FX["On-screen choreography\n(scroll • highlight • type • tap)"]
  end

  subgraph Cloud["☁️ Ello Voice Engine (cloud)"]
    ELLO["Ello assistant-service\n(session + tool routing)"]
    GEM["🧠 Gemini Live\n(speech-to-text • reasoning • text-to-speech)"]
  end

  SRV["🏦 SwiftLoan Backend\n(auth, PAN, offers, loans)"]

  MIC -- "PCM audio 16 kHz" --> AGENT
  AGENT -- "voice-audio-input (WebSocket)" --> ELLO
  ELLO <--> GEM
  ELLO -- "Ruby's voice (audio-output)" --> AGENT
  AGENT --> SPK
  ELLO -- "client-tool-call\n(do X on screen)" --> AGENT
  AGENT -- "runs the command" --> FX
  FX --> SCREEN
  SCREEN -- "normal API calls" --> SRV
  AGENT -- "page_context\n(what's on screen now)" --> ELLO
```

**Key idea:** the app and Ello hold a continuous two-way conversation over a **WebSocket**. Audio flows up, Ruby's voice flows down, and in between Ello sends **commands** ("tap this", "type that", "go to the next screen") that the app executes on the live UI — while continuously telling Ello **what is currently on screen** so Ruby always knows the state.

---

## 2. Where the audio comes from (the microphone)

Voice capture is **native**, not web — SwiftLoan is a React Native app with a purpose-built native audio module:

- **iOS:** `Voice/VoiceAudioModule.swift` · **Android:** `com/swiftloan/voice/VoiceAudioModule.kt`
- Wrapped for the app by [`src/voice/audio/nativeAudioBridge.ts`](../src/voice/audio/nativeAudioBridge.ts).

What happens when a call starts:

1. **Permission** — the app asks for the microphone (Android `RECORD_AUDIO`; on Android 12+ it also asks `BLUETOOTH_CONNECT` so a connected headset is used instead of the speaker). No microphone = no call; everything else is optional.
2. **Capture** — the native module records the mic as **16 kHz, mono, 16-bit PCM** and hands the app a stream of short audio **chunks** (base64-encoded).
3. **Playback** — Ruby's returning voice is played by the same native module (`PcmPlayer`). As it plays, it emits a **loudness level (0–1) per chunk**, which drives Ruby's **on-device "talking" avatar animation** — no external lip-sync service is involved.
4. **Routing & echo** — the native layer prefers a Bluetooth/wired headset when present and otherwise uses the speaker.

So the raw voice never touches a browser or a third-party recorder: it's captured by SwiftLoan's own native code and streamed straight to Ello.

---

## 3. How the app and Ello connect (session + transport)

```mermaid
sequenceDiagram
  participant App as 📱 App (ElloAgent)
  participant Ello as ☁️ Ello assistant-service
  participant Gem as 🧠 Gemini Live

  App->>Ello: POST /api/agents/{assistantId}/calls  (start a call)
  Ello-->>App: conversation_id
  App->>Ello: WebSocket connect
  App->>Ello: voice-session-start { conversation_id, client_tools[], page_context }
  Ello->>Gem: boot assistant (system prompt + tools + first screen)
  Ello-->>App: session-established
  Note over App,Ello: call is live — audio + commands now stream both ways
```

- **Transport is a WebSocket** by default ([`src/voice/transport/ws.ts`](../src/voice/transport/ws.ts)); an experimental WebRTC transport also exists. The app picks it at startup in [`src/voice/index.ts`](../src/voice/index.ts).
- **Ello is a separate cloud service** (the "assistant-service"), configured per environment ([`src/voice/config.ts`](../src/voice/config.ts)): an assistant ID, API key, API base and WebSocket URL. It is **not** the SwiftLoan loan backend.
- At **session start**, the app sends Ello three things: the **conversation id**, the **list of commands Ruby is allowed to use** (`client_tools`), and the **current screen** (`page_context`). Because the underlying model (Gemini Live) **cannot add commands mid-call**, the full command set is declared once, up front.

---

## 4. How Ello "really uses" the commands

Inside Ello, **Gemini Live** does three things at once in real time: **transcribes** the customer's speech, **reasons** about what to do (guided by Ruby's system prompt — her personality, the loan flow, the safety rules), and **speaks** the reply. When reasoning concludes that it should *act on the screen*, it doesn't describe the action in words — it **calls a command**.

```mermaid
sequenceDiagram
  participant Cust as 🗣️ Customer
  participant App as 📱 App
  participant Ello as ☁️ Ello + Gemini Live

  Cust->>App: "I want a loan of two lakhs"
  App->>Ello: voice-audio-input (streaming PCM)
  Ello->>Ello: transcribe → reason (Ruby's prompt)
  Ello-->>App: client-tool-call  set_loan_amount { amount: 200000 }
  App->>App: execute on the live screen (with scroll + highlight + type)
  App-->>Ello: client-tool-result { ok:true, applied:"₹2,00,000", controls_changed:[…] }
  Ello-->>App: voice-audio-output  "Done — I've set it to two lakhs…"
  App->>Cust: 🔊 Ruby speaks + screen shows the change
```

**The command channel (over the same WebSocket):**

| Direction | Message | Meaning |
|---|---|---|
| App → Ello | `voice-audio-input` | a chunk of the customer's microphone audio |
| App → Ello | `client-tools-update` | the screen changed — here's the new `page_context` |
| App → Ello | `client-tool-result` | result of a command Ruby asked for |
| Ello → App | `voice-audio-output` | a chunk of Ruby's spoken reply |
| Ello → App | `voice-audio-purge` | customer interrupted — stop talking (barge-in) |
| Ello → App | `conversation-text` | live transcript (what each side said) |
| Ello → App | **`client-tool-call`** | **do this on screen now** (name + arguments) |

**The commands Ruby can call** (declared to Ello at session start, defined in [`src/voice/tools.ts`](../src/voice/tools.ts)):

- **Read / point:** `read_screen` (what's on screen), `highlight` (spotlight an offer or a number), `show_field` (scroll a field into view).
- **Fill the form:** `fill_field` (type into a text field), `select_option` (pick a chip/option/card), `set_checkbox` (tick consent/toggles), `set_date`, `set_loan_amount`, or the generic `perform_ui_action`.
- **Move through the app:** `navigate_screen` / `navigate`, `continue_next` (go to the next step), `open_loan`, `logout`.
- **Preferences & memory:** `set_language` (Ruby's spoken language), `set_app_language` (the on-screen text), `save_applicant_details` (remember what the customer mentioned in passing).

Each command carries a short description and a parameter schema, so Gemini Live knows exactly when and how to use it — the model picks the command and the arguments; the app executes it.

---

## 5. Back in the mobile app — executing the command

When a `client-tool-call` arrives, the app's agent dispatches it to the matching command handler ([`src/voice/agent.ts`](../src/voice/agent.ts) → [`src/voice/tools.ts`](../src/voice/tools.ts)). The handler acts on the **live screen** — and critically, it finds the right control the same way a person would: **by the text that's visible**.

### How controls are found
The app keeps a live map of every actionable control on the current screen — the **action registry** ([`src/voice/actionRegistry.ts`](../src/voice/actionRegistry.ts) + [`src/voice/screenGraph.ts`](../src/voice/screenGraph.ts)). Most controls are discovered automatically from the rendered screen; a few are registered by name as an escape hatch (`useVoiceTarget`). So when Ruby says "fill the employment field" or "apply to HDFC", the command resolves to that control **by its on-screen label** — which means it works identically in English, Hindi, Telugu or Tamil (Ruby passes back the label she actually read).

### How the form is filled
```mermaid
flowchart LR
  TC["client-tool-call\nfill_field / select_option / set_checkbox"] --> R["resolve control by label"]
  R --> REVEAL["scroll it into view\n(revealTarget)"]
  REVEAL --> RING["light it up\n(focus ring)"]
  RING --> ACT["act: type char-by-char •\ntick • pick option"]
  ACT --> RESULT["report back:\nok, applied value,\nwhat changed on screen"]
```
- Typing is done **character by character** with soft key-tick sounds (`typeText`), so the customer *sees* the field being filled.
- Consent/checkboxes are only ticked after an explicit spoken "yes" — Ruby never agrees on the customer's behalf.
- **Sensitive fields are off-limits to Ruby.** The PAN and the OTP are **always typed by the customer themselves** ([`src/voice/sensitive.ts`](../src/voice/sensitive.ts)); Ruby asks for them conversationally but can't enter or read them back. This keeps the most sensitive data in the customer's own hands.

### How it navigates
`navigate_screen` / `continue_next` drive the app's own navigation (the hand-rolled screen state machine). On non-gated steps, once the required fields are filled, Ruby moves to the next screen automatically; gated actions (logout, confirming an amount) always wait for a clear spoken confirmation.

### How the app "responds" to the voice
Every agent action is **choreographed so the customer can follow along** ([`src/feedback/agentFx.ts`](../src/feedback/agentFx.ts)):
1. **Scroll** the target into view, 2. **ring** it to draw the eye, 3. **type / tap** with subtle sound, 4. **settle**.
On the offers and compare screens, the `highlight` command spotlights the exact offer or figure Ruby is talking about (e.g. the lowest-EMI number) and keeps it marked. Meanwhile Ruby's **voice plays through the speaker** and her **avatar animates** in time with it. Finally, the command's **result** (what changed, what's now on screen) is sent back to Ello, so Ruby's next sentence is grounded in what actually happened.

---

## 6. How Ello always knows what's on screen (page context)

For Ruby to behave correctly, Ello must always know the live state of the app — which screen, which controls, what's still required. The app streams this as **`page_context`**:

- Sent **at session start** (the first screen) and then as **deltas** whenever the screen changes ([`src/voice/pageContextDelta.ts`](../src/voice/pageContextDelta.ts)).
- Includes the current screen, the actionable controls and their state, any **missing required fields**, a short **account summary**, and **idle seconds** (so Ruby can gently re-engage a quiet customer).
- Sent politely: updates are **held back while Ruby is mid-sentence** and flushed once she stops, so context never interrupts speech.

This is what lets Ruby say "I've filled your date of birth — now I just need your employment type", because the app told her exactly which fields remain.

---

## 7. Safety, privacy, and resilience (what to tell clients)

- **PAN & OTP never leave the customer's hands** — Ruby cannot type or read them; she only prompts.
- **Ruby operates the app, not the backend** — she taps the same buttons a person would, so every lender call, PAN check and offer fetch goes through the app's normal, audited flows and server-side protections (PAN is encrypted at rest and never logged in clear).
- **Explicit consent for consent** — checkboxes and any irreversible action require a clear spoken "yes".
- **Barge-in** — the customer can interrupt at any time; Ruby stops talking immediately (`voice-audio-purge`).
- **Graceful fallback** — if the microphone, network or voice engine is unavailable, the app stays fully usable by touch; voice is purely additive.
- **Languages** — Ruby speaks warm Indian English, Hindi, Telugu and Tamil, and can switch the app's on-screen language too — while still operating the UI by the labels she reads.

---

## 8. One-line summary for a slide

> *The customer talks to Ruby → the phone streams their voice to the Ello cloud engine (Gemini Live) → Ruby understands and decides what to do → Ello sends commands back → the SwiftLoan app scrolls, fills the form, navigates and highlights exactly what Ruby is doing → Ruby speaks, the screen responds, and the customer watches their loan application complete itself — hands-free.*

---

### Source map (for engineers)
| Area | Files |
|---|---|
| Transport pick | `src/voice/index.ts` |
| The agent (protocol, audio, dispatch) | `src/voice/agent.ts` |
| Ello session + endpoints | `src/voice/transport/sessionApi.ts`, `src/voice/config.ts` |
| WebSocket | `src/voice/transport/ws.ts` (WebRTC: `src/voice/transports/webrtc/`) |
| Native mic + playback | `src/voice/audio/nativeAudioBridge.ts`, `ios/.../VoiceAudioModule.swift`, `android/.../VoiceAudioModule.kt` |
| Commands (tools) | `src/voice/tools.ts`, `src/voice/registry.ts` |
| Control discovery | `src/voice/actionRegistry.ts`, `src/voice/screenGraph.ts`, `src/voice/useVoiceTarget.ts` |
| On-screen choreography | `src/feedback/agentFx.ts` |
| Page context | `src/voice/pageContextDelta.ts` |
| Sensitive-field guard | `src/voice/sensitive.ts` |
| Ruby's behaviour (prompt) | `prompts/ello-inapp-copilot-prompt.md` |
