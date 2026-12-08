import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import {
  Camera,
  Eye,
  Flame,
  Gauge,
  KeyRound,
  Layers,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react-native';
import { ScannedPage3D, TutorMessage } from './src/types';
import { autoDetectPageTo3D, askPageTutor } from './src/services/geminiApi';
import { loadApiKey, saveApiKey } from './src/services/storage';
import { Living3DView } from './src/components/Living3DView';

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // API key stored securely in iOS Keychain / Android Keystore
  const [apiKey, setApiKey] = useState('');
  const [keyLoaded, setKeyLoaded] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');

  // Hands-free automatic recognition state
  const [autoWatching, setAutoWatching] = useState(true);
  const [statusHint, setStatusHint] = useState('Point at any book page…');
  const [scanError, setScanError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  // Active 3D experience automatically lifted off the detected page
  const [page3D, setPage3D] = useState<ScannedPage3D | null>(null);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [exploded, setExploded] = useState(false);
  const [autoSpin, setAutoSpin] = useState(true);
  const [arDeskMode, setArDeskMode] = useState(true);
  const [simSpeed, setSimSpeed] = useState(1.0);
  const [simIntensity, setSimIntensity] = useState(0.75);
  const [actionPulse, setActionPulse] = useState(0);

  // Voice Tutor state
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);

  useEffect(() => {
    loadApiKey().then((k) => {
      setApiKey(k);
      setKeyDraft(k);
      setKeyLoaded(true);
    });
    return () => {
      Speech.stop();
    };
  }, []);

  const stopVoice = useCallback(() => {
    Speech.stop();
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    async (text: string, rate = 0.94, pitch = 1.0) => {
      if (!voiceEnabled || !text.trim()) return;
      try {
        await Speech.stop();
      } catch {
        // ignore if nothing was speaking
      }
      setIsSpeaking(true);
      Speech.speak(text, {
        language: 'en-US',
        rate,
        pitch,
        volume: 1.0,
        useApplicationAudioSession: false,
        onStart: () => setIsSpeaking(true),
        onDone: () => setIsSpeaking(false),
        onStopped: () => setIsSpeaking(false),
        onError: () => setIsSpeaking(false),
      });
    },
    [voiceEnabled]
  );

  // =========================================================================
  // HANDS-FREE AUTOMATIC RECOGNITION LOOP (Zero tapping, zero shutter!)
  // =========================================================================
  useEffect(() => {
    if (!permission?.granted || !cameraReady || !keyLoaded) return;
    if (!apiKey.trim() || !autoWatching || page3D || showKeyModal) return;

    let cancelled = false;

    const tick = async () => {
      if (cancelled || inFlightRef.current || !cameraRef.current) return;
      inFlightRef.current = true;
      setScanError(null);

      try {
        // Silent, fast frame capture — no shutter sound, no user action needed
        const frame = await cameraRef.current.takePictureAsync({
          quality: 0.35,
          base64: true,
          shutterSound: false,
        });

        if (cancelled || !frame?.base64 || !frame?.uri) return;

        setStatusHint('Recognizing page…');
        const res = await autoDetectPageTo3D(frame.base64, frame.uri, apiKey);
        if (cancelled) return;

        if (res.detected && res.page) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          setPage3D(res.page);
          setSelectedPartId(null);
          setExploded(false);
          setArDeskMode(true);
          setMessages([{ id: `intro-${Date.now()}`, role: 'tutor', text: res.page.summary }]);
          speak(res.page.summary, res.page.voiceRate, res.page.voicePitch);
        } else {
          setStatusHint(res.hint || 'Point at a book page & tap to scan');
          // Stop looping so we never waste your free daily quota on empty frames
          setAutoWatching(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setScanError(err?.message || 'Recognition paused — check API key or quota.');
          setAutoWatching(false);
        }
      } finally {
        inFlightRef.current = false;
      }
    };

    // Auto-recognize ONCE after 2s of pointing at the page (uses only 1 API call per page!)
    const initialTimer = setTimeout(tick, 2000);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
    };
  }, [permission?.granted, cameraReady, keyLoaded, apiKey, autoWatching, page3D, showKeyModal, speak]);

  const handleSelectPart = (partId: string) => {
    if (!page3D) return;
    Haptics.selectionAsync().catch(() => {});
    setSelectedPartId(partId);
    const part = page3D.parts.find((p) => p.id === partId);
    if (!part) return;
    const reply = `${part.name}: ${part.explanation}${part.funFact ? ` ${part.funFact}` : ''}`;
    setMessages((prev) => [...prev, { id: `p-${Date.now()}`, role: 'tutor', text: reply, highlightPartId: partId }]);
    speak(reply, page3D.voiceRate, page3D.voicePitch);
  };

  const handleAsk = async (raw?: string) => {
    const q = (raw ?? question).trim();
    if (!q || !page3D || isAsking) return;
    setQuestion('');
    stopVoice();
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);

    setIsAsking(true);
    try {
      const reply = await askPageTutor(q, page3D, messages, apiKey);
      if (reply.highlightPartId) setSelectedPartId(reply.highlightPartId);
      if (reply.sceneAction === 'explode') setExploded(true);
      if (reply.sceneAction === 'assemble') setExploded(false);
      setMessages((prev) => [
        ...prev,
        { id: `t-${Date.now()}`, role: 'tutor', text: reply.answer, highlightPartId: reply.highlightPartId },
      ]);
      speak(reply.answer, page3D.voiceRate, page3D.voicePitch);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { id: `err-${Date.now()}`, role: 'tutor', text: err?.message || 'Could not reach Gemini.' },
      ]);
    } finally {
      setIsAsking(false);
    }
  };

  const handleSaveKey = async () => {
    const trimmed = keyDraft.trim();
    setApiKey(trimmed);
    await saveApiKey(trimmed);
    setShowKeyModal(false);
    setScanError(null);
    if (trimmed) setAutoWatching(true);
  };

  const handleScanNextPage = () => {
    stopVoice();
    setPage3D(null);
    setSelectedPartId(null);
    setScanError(null);
    setStatusHint('Point at the next book page…');
    setAutoWatching(true);
  };

  if (!permission) return <View style={styles.container} />;

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.permissionScreen}>
        <StatusBar style="light" />
        <Camera size={42} color="#38bdf8" />
        <Text style={styles.permTitle}>Point at any printed book</Text>
        <Text style={styles.permBody}>
          LivingPage 3D automatically recognizes any page in front of your camera and lifts the drawing into 3D.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
          <Text style={styles.primaryBtnText}>Allow Camera Access</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar style="light" />

      {/* Always-live unobscured rear camera */}
      {(!page3D || arDeskMode) && (
        <CameraView
          ref={cameraRef}
          style={styles.fill}
          facing="back"
          onCameraReady={() => setCameraReady(true)}
        />
      )}

      {/* Automatically lifted 3D interactive AR simulation floating right over the live camera */}
      {page3D && (
        <Living3DView
          page={page3D}
          selectedPartId={selectedPartId}
          onTapPart={handleSelectPart}
          exploded={exploded}
          autoSpin={autoSpin}
          transparentBg={arDeskMode}
          simSpeed={simSpeed}
          simIntensity={simIntensity}
          actionPulse={actionPulse}
        />
      )}

      {/* Floating Top Bar */}
      <SafeAreaView style={styles.topOverlay}>
        {page3D ? (
          <>
            <TouchableOpacity style={styles.glassBtn} onPress={handleScanNextPage}>
              <RefreshCw size={15} color="#fff" />
              <Text style={styles.glassBtnText}>Next Page</Text>
            </TouchableOpacity>

            <View style={styles.titlePill}>
              <Text style={styles.titleText} numberOfLines={1}>
                {page3D.title}
              </Text>
              <Text style={styles.subtitleText} numberOfLines={1}>
                {page3D.voicePersona.toUpperCase()} · {page3D.subtitle}
              </Text>
            </View>

            <TouchableOpacity
              style={styles.iconCircle}
              onPress={() => {
                if (isSpeaking) stopVoice();
                setVoiceEnabled((v) => !v);
              }}
            >
              {voiceEnabled ? <Volume2 size={18} color="#fff" /> : <VolumeX size={18} color="#94a3b8" />}
            </TouchableOpacity>
          </>
        ) : (
          <>
            <View style={styles.brandPill}>
              <Sparkles size={15} color="#38bdf8" />
              <Text style={styles.brandText}>LivingPage 3D</Text>
            </View>

            <TouchableOpacity
              style={[styles.keyPill, apiKey ? styles.keyPillConnected : null]}
              onPress={() => setShowKeyModal(true)}
            >
              <KeyRound size={14} color={apiKey ? '#34d399' : '#f8fafc'} />
              <Text style={[styles.keyPillText, apiKey ? { color: '#34d399' } : null]}>
                {apiKey ? 'Auto-Scan On' : 'Add API Key'}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </SafeAreaView>

      {/* Bottom HUD: Watching state (no shutter button!) */}
      {!page3D && (
        <View style={styles.watchHud}>
          {!apiKey ? (
            <TouchableOpacity style={styles.setupCard} onPress={() => setShowKeyModal(true)}>
              <KeyRound size={18} color="#38bdf8" />
              <Text style={styles.setupText}>Tap to add your Gemini API key — auto-recognition starts instantly</Text>
            </TouchableOpacity>
          ) : scanError ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{scanError}</Text>
              <TouchableOpacity onPress={() => setScanError(null)}>
                <Text style={styles.retryLink}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.watchPill}
              onPress={() => {
                setScanError(null);
                setStatusHint('Recognizing page…');
                setAutoWatching(true);
              }}
            >
              {autoWatching ? (
                <ActivityIndicator size="small" color="#38bdf8" />
              ) : (
                <RefreshCw size={15} color="#38bdf8" />
              )}
              <Text style={styles.watchText}>
                {autoWatching ? statusHint : `${statusHint} · Tap to re-check`}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Bottom Interactive AR Simulation & Tutor Sheet */}
      {page3D && (
        <View style={styles.bottomSheet}>
          {/* Live Simulation Controls: Subject-Specific Trigger + Speed + Intensity */}
          <View style={styles.simRow}>
            <TouchableOpacity
              style={styles.actionTriggerBtn}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
                setActionPulse((c) => c + 1);
              }}
            >
              <Zap size={14} color="#fff" />
              <Text style={styles.actionTriggerText}>{page3D.simulation.actionLabel}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.simCycleChip}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setSimSpeed((s) => (s < 0.7 ? 1.0 : s < 1.5 ? 2.0 : 0.4));
              }}
            >
              <Gauge size={13} color="#38bdf8" />
              <Text style={styles.ctrlChipText}>
                {page3D.simulation.speedLabel}: {simSpeed.toFixed(1)}x
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.simCycleChip}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setSimIntensity((v) => (v < 0.5 ? 0.75 : v < 0.9 ? 1.0 : 0.3));
              }}
            >
              <Flame size={13} color="#fb923c" />
              <Text style={styles.ctrlChipText}>
                {page3D.simulation.intensityLabel}: {Math.round(simIntensity * 100)}%
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.controlsRow}>
            <TouchableOpacity
              style={[styles.ctrlChip, exploded ? styles.ctrlChipActive : null]}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setExploded((v) => !v);
              }}
            >
              <Layers size={14} color={exploded ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>{exploded ? 'Assemble' : 'Explode'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlChip, arDeskMode ? styles.ctrlChipActive : null]}
              onPress={() => setArDeskMode((v) => !v)}
            >
              <Eye size={14} color={arDeskMode ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>{arDeskMode ? 'Desk AR' : 'Studio'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlChip, autoSpin ? styles.ctrlChipActive : null]}
              onPress={() => setAutoSpin((v) => !v)}
            >
              <Sparkles size={14} color={autoSpin ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>Spin</Text>
            </TouchableOpacity>

            {isSpeaking ? (
              <TouchableOpacity style={styles.interruptChip} onPress={stopVoice}>
                <Square size={12} color="#fda4af" />
                <Text style={styles.ctrlChipText}>Stop</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.ctrlChip}
                onPress={() => {
                  const latest = messages[messages.length - 1]?.text || page3D.summary;
                  setVoiceEnabled(true);
                  Speech.speak(latest, {
                    language: 'en-US',
                    rate: page3D.voiceRate,
                    pitch: page3D.voicePitch,
                    volume: 1.0,
                    useApplicationAudioSession: false,
                    onStart: () => setIsSpeaking(true),
                    onDone: () => setIsSpeaking(false),
                    onStopped: () => setIsSpeaking(false),
                    onError: () => setIsSpeaking(false),
                  });
                }}
              >
                <Volume2 size={14} color="#38bdf8" />
                <Text style={styles.ctrlChipText}>Read Aloud</Text>
              </TouchableOpacity>
            )}
          </View>

          {page3D.parts.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.partsScroll}
            >
              {page3D.parts.map((p) => {
                const active = selectedPartId === p.id;
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.partChip, active ? styles.partChipActive : null]}
                    onPress={() => handleSelectPart(p.id)}
                  >
                    <Text style={styles.partChipText}>{p.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {messages.length > 0 && (
            <ScrollView style={styles.tutorBox} nestedScrollEnabled>
              <Text style={styles.tutorText}>{messages[messages.length - 1].text}</Text>
            </ScrollView>
          )}

          <View style={styles.askRow}>
            <TextInput
              style={styles.askInput}
              placeholder="Ask a question or say “explode it”…"
              placeholderTextColor="#94a3b8"
              value={question}
              onChangeText={setQuestion}
              onSubmitEditing={() => handleAsk()}
              returnKeyType="send"
            />
            <TouchableOpacity
              style={[styles.sendBtn, (!question.trim() || isAsking) ? { opacity: 0.45 } : null]}
              disabled={!question.trim() || isAsking}
              onPress={() => handleAsk()}
            >
              {isAsking ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Send size={16} color="#fff" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Gemini API Key Modal */}
      <Modal visible={showKeyModal} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Gemini API Key</Text>
              <TouchableOpacity onPress={() => setShowKeyModal(false)}>
                <X size={20} color="#94a3b8" />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalDesc}>
              Saved securely in your device Keychain / Keystore. Once added, just point your camera at any book page — it recognizes and lifts it into 3D automatically.
            </Text>
            <TextInput
              style={styles.keyInput}
              placeholder="Paste AIza... key"
              placeholderTextColor="#64748b"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={keyDraft}
              onChangeText={setKeyDraft}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleSaveKey}>
              <Text style={styles.primaryBtnText}>Start Auto-Recognition</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#07090e' },
  fill: { flex: 1, width: '100%', height: '100%' },
  permissionScreen: {
    flex: 1,
    backgroundColor: '#07090e',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 14,
  },
  permTitle: { color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center' },
  permBody: { color: '#94a3b8', fontSize: 14, textAlign: 'center', lineHeight: 21 },
  primaryBtn: {
    backgroundColor: '#f43f5e',
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 99,
    alignItems: 'center',
    marginTop: 6,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 42 : 12,
    gap: 10,
  },
  brandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(15,20,30,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 99,
  },
  brandText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  keyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15,20,30,0.75)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 99,
  },
  keyPillConnected: {
    backgroundColor: 'rgba(16,185,129,0.18)',
    borderColor: 'rgba(16,185,129,0.45)',
  },
  keyPillText: { color: '#f8fafc', fontWeight: '600', fontSize: 12.5 },
  watchHud: {
    position: 'absolute',
    bottom: 38,
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  watchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(11,15,24,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.4)',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 99,
  },
  watchText: { color: '#e0f2fe', fontSize: 13.5, fontWeight: '600' },
  setupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(15,20,30,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.45)',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 18,
  },
  setupText: { color: '#e2e8f0', fontSize: 13, fontWeight: '600', flex: 1 },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(15,20,30,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.5)',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
  },
  errorText: { color: '#fecdd3', fontSize: 13, flex: 1 },
  retryLink: { color: '#38bdf8', fontWeight: '700', fontSize: 13 },
  glassBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15,20,30,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 99,
  },
  glassBtnText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  titlePill: {
    flex: 1,
    backgroundColor: 'rgba(15,20,30,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
  },
  titleText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  subtitleText: { color: '#94a3b8', fontSize: 11 },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(15,20,30,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomSheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(13,17,26,0.9)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    gap: 10,
  },
  controlsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  simRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  actionTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f43f5e',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
  },
  actionTriggerText: { color: '#fff', fontSize: 12.5, fontWeight: '700' },
  simCycleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(56,189,248,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.35)',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 99,
  },
  ctrlChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  ctrlChipActive: {
    backgroundColor: 'rgba(244,63,94,0.2)',
    borderColor: 'rgba(244,63,94,0.55)',
  },
  interruptChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(244,63,94,0.28)',
    borderWidth: 1,
    borderColor: '#f43f5e',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  ctrlChipText: { color: '#f8fafc', fontSize: 12, fontWeight: '600' },
  partsScroll: { gap: 8, paddingVertical: 2 },
  partChip: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  partChipActive: {
    backgroundColor: 'rgba(56,189,248,0.22)',
    borderColor: '#38bdf8',
  },
  partChipText: { color: '#e2e8f0', fontSize: 12, fontWeight: '600' },
  tutorBox: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 12,
    padding: 11,
    maxHeight: 110,
  },
  tutorText: { color: '#e2e8f0', fontSize: 13, lineHeight: 19 },
  askRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  askInput: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
    color: '#fff',
    fontSize: 13.5,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#f43f5e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5,7,12,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#121722',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 20,
    gap: 12,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  modalDesc: { color: '#94a3b8', fontSize: 13, lineHeight: 19 },
  keyInput: {
    backgroundColor: '#1a2234',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: '#fff',
    fontSize: 14,
  },
});
