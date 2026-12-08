# LivingPage 3D

Point your iPhone or Android camera at any page of any printed book — it automatically recognizes the page, lifts an interactive 3D AR simulation off the paper, and reads the page aloud in-character (poet for poetry, storyteller for fiction, guide for diagrams).

## Features
- **Hands-Free Auto-Recognition:** Point your camera at any book page — no shutter button or pre-filled library.
- **Interactive 3D AR Simulation:** Direct 3D touch raycasting, pinch-to-scale, drag-to-spin, explode/assemble, live 3D particles, and subject-specific simulation controls floating over your live camera.
- **Expressive In-Character Reading & Q&A:** Automatically adapts reading style (`poet`, `storyteller`, `playful`, `dramatic`, `educator`) and answers follow-up questions in-character while controlling the 3D scene.
- **Built with Expo SDK 58 (iOS & Android)**, Three.js (`expo-gl` + `expo-three`), and the Gemini Interactions API (`gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` / `gemini-4-hydrogen`).

## Quick Start

```bash
npm install --legacy-peer-deps
cp .env.example .env
# Add your Gemini API key from https://aistudio.google.com/apikey to .env
npx expo start --clear
```

Scan the QR code with **Expo Go (SDK 58)** on iPhone or Android, or press `i` for iOS Simulator / `a` for Android Emulator.
