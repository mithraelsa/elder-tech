# Elder-Tech

A responsive remote support web app with separate older adult and helper dashboards, authenticated demo accounts, live help requests, WebRTC audio/video and screen sharing, and a live pointer for visual guidance.

## Requirements

- Node.js 18 or newer
- A modern browser. Camera, microphone, and screen sharing require HTTPS in production (localhost is allowed for development). Screen capture availability varies on Android browsers.

## Install and run

```sh
npm install
npm start
```

Open http://localhost:3000 in two browser sessions to try both roles.

| Role | Email | Password |
| --- | --- | --- |
| Older adult | `margaret@example.com` | `Welcome123!` |
| Helper | `alex@example.com` | `Welcome123!` |

For a non-demo deployment set `JWT_SECRET`, `ELDER_EMAIL`, `ELDER_PASSWORD`, `HELPER_EMAIL`, and `HELPER_PASSWORD` before the first start. The server creates `elder-tech.sqlite` and stores password hashes, user records, and help requests there. The two built-in users are demo accounts. Add account provisioning and HTTPS before deploying with real user information.

## Features

- Separate, accessible dashboards and large touch targets
- Password-hash checked sign-in and signed session tokens
- Socket.IO help notifications and session signaling
- Browser peer-to-peer WebRTC calls and optional screen sharing
- Helper pointer coordinates over the shared screen
- Responsive desktop and phone layouts

WebRTC signaling uses a public STUN server; restrictive networks may need a TURN service configured in `server.js`. Mobile screen sharing support depends on the browser and operating system. For production, configure HTTPS, a stable secret, and account provisioning; the demo credentials are public in this README.
