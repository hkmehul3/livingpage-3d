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
import * as Haptics from 'expo-haptics';
import {
  Box,
  Camera,
  Eye,
  Flame,
  Gauge,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Tag,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react-native';
import { ArVisualMode, ScannedPage3D, TutorMessage } from './src/types';
import { autoDetectPageTo3D, askPageTutor, askPageTutorWithAudio } from './src/services/geminiApi';
import { loadApiKey, saveApiKey } from './src/services/storage';
import {
  speakExpressive,
  startMicRecording,
  stopAllVoice,
  stopMicRecording,
} from './src/services/voiceEngine';
import { usePageStabilityTrigger } from './src/hooks/usePageStabilityTrigger';
import { Living3DView } from './src/components/Living3DView';

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // API key (auto-loaded from .env or SecureStore)
  const [apiKey, setApiKey] = useState('');
  const [keyLoaded, setKeyLoaded] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');

  // Hands-free recognition state
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [statusHint, setStatusHint] = useState('Hold steady over any book page…');
  const [scanError, setScanError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  // Active 3D AR experience
  const [page3D, setPage3D] = useState<ScannedPage3D | null>(null);
  const [visualMode, setVisualMode] = useState<ArVisualMode>('model3d');
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [exploded, setExploded] = useState(false);
  const [autoSpin, setAutoSpin] = useState(true);
  const [arDeskMode, setArDeskMode] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [simSpeed, setSimSpeed] = useState(1.0);
  const [simIntensity, setSimIntensity] = useState(0.75);
  const [actionPulse, setActionPulse] = useState(0);

  // Expressive Gemini 3.8 TTS + Voice Mic state
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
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
      stopAllVoice();
    };
  }, []);

  const stopVoice = useCallback(async () => {
    await stopAllVoice();
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    async (text: string, page?: ScannedPage3D | null) => {
      if (!voiceEnabled || !text.trim()) return;
      const target = page ?? page3D;
      await speakExpressive({
        text,
        persona: target?.voicePersona || 'storyteller',
        rate: target?.voiceRate ?? 0.92,
        pitch: target?.voicePitch ?? 1.0,
        apiKey,
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
    },
    [voiceEnabled, page3D, apiKey]
  );

  const captureAndRecognize = useCallback(async () => {
    if (inFlightRef.current || !cameraRef.current || !apiKey.trim()) return;
    inFlightRef.current = true;
    setIsRecognizing(true);
    setScanError(null);
    setStatusHint('Recognizing page…');

    try {
      const frame = await cameraRef.current.takePictureAsync({
        quality: 0.38,
        base64: true,
        shutterSound: false,
      });
      if (!frame?.base64 || !frame?.uri) return;

      const res = await autoDetectPageTo3D(frame.base64, frame.uri, apiKey);
      if (res.detected && res.page) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        setPage3D(res.page);
        setVisualMode('model3d');
        setSelectedPartId(null);
        setExploded(false);
        setArDeskMode(true);
        setSimSpeed(1.0);
        setSimIntensity(0.75);
        setMessages([{ id: `intro-${Date.now()}`, role: 'tutor', text: res.page.summary }]);
        speak(res.page.summary, res.page);
      } else {
        setStatusHint(res.hint || 'Move to a book page & hold steady');
      }
    } catch (err: any) {
      setScanError(err?.message || 'Recognition error — check API key or quota.');
    } finally {
      inFlightRef.current = false;
      setIsRecognizing(false);
    }
  }, [apiKey, speak]);

  // Hands-free accelerometer stability trigger (zero taps, zero wasted quota while still!)
  const watchEnabled = Boolean(
    permission?.granted && cameraReady && keyLoaded && apiKey.trim() && !page3D && !showKeyModal
  );
  const stability = usePageStabilityTrigger(watchEnabled, captureAndRecognize);

  const handleSelectPart = useCallback(
    (partId: string) => {
      if (!page3D) return;
      Haptics.selectionAsync().catch(() => {});
      setSelectedPartId(partId);
      const part = page3D.parts.find((p) => p.id === partId);
      if (!part) return;
      const reply = `${part.name}: ${part.explanation}${part.funFact ? ` ${part.funFact}` : ''}`;
      setMessages((prev) => [...prev, { id: `p-${Date.now()}`, role: 'tutor', text: reply, highlightPartId: partId }]);
      speak(reply, page3D);
    },
    [page3D, speak]
  );

  const applyTutorReply = useCallback(
    (reply: { answer: string; highlightPartId: string | null; sceneAction: string; triggerAction?: boolean }) => {
      if (reply.highlightPartId) setSelectedPartId(reply.highlightPartId);
      if (reply.sceneAction === 'explode') setExploded(true);
      if (reply.sceneAction === 'assemble') setExploded(false);
      if (reply.triggerAction) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
        setActionPulse((c) => c + 1);
      }
      setMessages((prev) => [
        ...prev,
        { id: `t-${Date.now()}`, role: 'tutor', text: reply.answer, highlightPartId: reply.highlightPartId },
      ]);
      speak(reply.answer, page3D);
    },
    [page3D, speak]
  );

  const handleAsk = async (raw?: string) => {
    const q = (raw ?? question).trim();
    if (!q || !page3D || isAsking) return;
    setQuestion('');
    await stopVoice();
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);

    setIsAsking(true);
    try {
      const reply = await askPageTutor(q, page3D, messages, apiKey);
      applyTutorReply(reply);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { id: `err-${Date.now()}`, role: 'tutor', text: err?.message || 'Could not reach Gemini.' },
      ]);
    } finally {
      setIsAsking(false);
    }
  };

  // Tap Mic to interrupt the voice and speak a question out loud!
  const handleToggleMic = async () => {
    if (!page3D || isAsking) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    if (!isRecording) {
      const started = await startMicRecording();
      if (started) {
        setIsSpeaking(false);
        setIsRecording(true);
      }
      return;
    }

    setIsRecording(false);
    setIsAsking(true);
    try {
      const rec = await stopMicRecording();
      if (!rec) return;
      const reply = await askPageTutorWithAudio(rec.base64, rec.mimeType, page3D, messages, apiKey);
      if (reply.transcript) {
        setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: reply.transcript! }]);
      }
      applyTutorReply(reply);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { id: `err-${Date.now()}`, role: 'tutor', text: err?.message || 'Could not understand audio.' },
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
  };

  const handleScanNextPage = async () => {
    await stopVoice();
    setPage3D(null);
    setSelectedPartId(null);
    setScanError(null);
    setStatusHint('Move to the next page & hold steady…');
  };

  if (!permission) return <View style={styles.container} />;

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.permissionScreen}>
        <StatusBar style="light" />
        <Camera size={42} color="#38bdf8" />
        <Text style={styles.permTitle}>Point at any printed book</Text>
        <Text style={styles.permBody}>
          LivingPage 3D automatically recognizes any page when you hold steady, lifts an interactive 3D AR simulation off the paper, and reads it aloud in-character.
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

      {/* Always-live rear camera */}
      {(!page3D || arDeskMode) && (
        <CameraView
          ref={cameraRef}
          style={styles.fill}
          facing="back"
          onCameraReady={() => setCameraReady(true)}
        />
      )}

      {/* Interactive 3D AR Simulation + Floating Part Labels */}
      {page3D && (
        <Living3DView
          page={page3D}
          visualMode={visualMode}
          selectedPartId={selectedPartId}
          onTapPart={handleSelectPart}
          exploded={exploded}
          autoSpin={autoSpin}
          transparentBg={arDeskMode}
          showLabels={showLabels}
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
                {apiKey ? 'Hands-Free On' : 'Add API Key'}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </SafeAreaView>

      {/* Bottom Hands-Free Stability HUD (no shutter button!) */}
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
              <TouchableOpacity onPress={captureAndRecognize}>
                <Text style={styles.retryLink}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.watchPill} onPress={captureAndRecognize} disabled={isRecognizing}>
              {isRecognizing || stability === 'settling' ? (
                <ActivityIndicator size="small" color="#38bdf8" />
              ) : (
                <Sparkles size={15} color="#38bdf8" />
              )}
              <Text style={styles.watchText}>
                {isRecognizing
                  ? 'Recognizing page & building 3D…'
                  : stability === 'moving'
                  ? 'Aim at a book page…'
                  : stability === 'settling'
                  ? 'Hold steady…'
                  : statusHint}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Bottom Interactive AR Simulation & Voice Sheet */}
      {page3D && (
        <View style={styles.bottomSheet}>
          {/* Live Simulation Controls */}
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
                {page3D.simulation.speedLabel} {simSpeed.toFixed(1)}x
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
                {page3D.simulation.intensityLabel} {Math.round(simIntensity * 100)}%
              </Text>
            </TouchableOpacity>
          </View>

          {/* AR Visual & Voice Controls */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.controlsRow}>
            <TouchableOpacity
              style={[styles.ctrlChip, visualMode === 'artpop' ? styles.ctrlChipActive : null]}
              onPress={() => setVisualMode((m) => (m === 'model3d' ? 'artpop' : 'model3d'))}
            >
              {visualMode === 'model3d' ? (
                <ImageIcon size={13} color="#e2e8f0" />
              ) : (
                <Box size={13} color="#fda4af" />
              )}
              <Text style={styles.ctrlChipText}>
                {visualMode === 'model3d' ? 'Art Pop-Out' : '3D Model'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlChip, exploded ? styles.ctrlChipActive : null]}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setExploded((v) => !v);
              }}
            >
              <Layers size={13} color={exploded ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>{exploded ? 'Assemble' : 'Explode'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlChip, showLabels ? styles.ctrlChipActive : null]}
              onPress={() => setShowLabels((v) => !v)}
            >
              <Tag size={13} color={showLabels ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>Labels</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlChip, arDeskMode ? styles.ctrlChipActive : null]}
              onPress={() => setArDeskMode((v) => !v)}
            >
              <Eye size={13} color={arDeskMode ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>{arDeskMode ? 'Desk AR' : 'Studio'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlChip, autoSpin ? styles.ctrlChipActive : null]}
              onPress={() => setAutoSpin((v) => !v)}
            >
              <Sparkles size={13} color={autoSpin ? '#fda4af' : '#e2e8f0'} />
              <Text style={styles.ctrlChipText}>Spin</Text>
            </TouchableOpacity>

            {isSpeaking ? (
              <TouchableOpacity style={styles.interruptChip} onPress={stopVoice}>
                <Square size={11} color="#fda4af" />
                <Text style={styles.ctrlChipText}>Stop</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.ctrlChip}
                onPress={() => {
                  const latest = messages[messages.length - 1]?.text || page3D.summary;
                  setVoiceEnabled(true);
                  speak(latest, page3D);
                }}
              >
                <Volume2 size={13} color="#38bdf8" />
                <Text style={styles.ctrlChipText}>Read Aloud</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          {/* Latest Recitation / Answer */}
          {messages.length > 0 && (
            <ScrollView style={styles.tutorBox} nestedScrollEnabled>
              <Text style={styles.tutorText}>{messages[messages.length - 1].text}</Text>
            </ScrollView>
          )}

          {/* Talk-to-Interrupt Mic + Text Ask Bar */}
          <View style={styles.askRow}>
            <TouchableOpacity
              style={[styles.micBtn, isRecording ? styles.micBtnRecording : null]}
              onPress={handleToggleMic}
              disabled={isAsking}
            >
              {isRecording ? <MicOff size={18} color="#fff" /> : <Mic size={18} color="#fff" />}
            </TouchableOpacity>

            <TextInput
              style={styles.askInput}
              placeholder={isRecording ? 'Listening… tap mic to send' : 'Ask or tap mic to interrupt…'}
              placeholderTextColor="#94a3b8"
              value={question}
              onChangeText={setQuestion}
              onSubmitEditing={() => handleAsk()}
              returnKeyType="send"
              editable={!isRecording}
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
              Saved securely in your device Keychain / Keystore. Powers hands-free page recognition, 3D AR simulation, and expressive Gemini 3.8 TTS reading.
            </Text>
            <TextInput
              style={styles.keyInput}
              placeholder="Paste AIza... or AQ... key"
              placeholderTextColor="#64748b"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={keyDraft}
              onChangeText={setKeyDraft}
            />
            <TouchableOpacity style={styles.primaryBtn} onPress={handleSaveKey}>
              <Text style={styles.primaryBtnText}>Save & Start</Text>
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
    backgroundColor: 'rgba(11,15,24,0.84)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.45)',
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
    backgroundColor: 'rgba(13,17,26,0.92)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    gap: 9,
  },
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
  controlsRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 2 },
  ctrlChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 11,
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
  tutorBox: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 12,
    padding: 11,
    maxHeight: 105,
  },
  tutorText: { color: '#e2e8f0', fontSize: 13, lineHeight: 19 },
  askRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  micBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#0ea5e9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtnRecording: {
    backgroundColor: '#e11d48',
  },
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
