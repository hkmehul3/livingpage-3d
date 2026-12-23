import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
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
  BookMarked,
  Box,
  Camera,
  Eye,
  Film,
  Flame,
  Gauge,
  Image as ImageIcon,
  KeyRound,
  Layers,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react-native';
import { ArVisualMode, ScannedPage3D, SpatialMode, TutorMessage } from './src/types';
import { autoDetectPageTo3D, askPageTutor, askPageTutorWithAudio, getBackendBaseUrl } from './src/services/geminiApi';
import { MobileGeminiLiveClient } from './src/services/liveVoiceClient';
import { loadApiKey, saveApiKey } from './src/services/storage';
import {
  attachVideoToSavedPage,
  deleteSavedPage,
  loadSavedLibrary,
  savePageToLibrary,
} from './src/services/libraryStore';
import { generatePageShortFilm } from './src/services/filmEngine';
import {
  speakExpressive,
  startMicRecording,
  stopAllVoice,
  stopMicRecording,
} from './src/services/voiceEngine';
import { usePageStabilityTrigger } from './src/hooks/usePageStabilityTrigger';
import { Living3DView } from './src/components/Living3DView';
import { FloatingFilmCard } from './src/components/FloatingFilmCard';

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // API key (auto-loaded from .env or SecureStore)
  const [apiKey, setApiKey] = useState('');
  const [keyLoaded, setKeyLoaded] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');

  // Hands-free recognition + Zero-Wait Instant Lift state
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [instantLiftUri, setInstantLiftUri] = useState<string | null>(null);
  const liftAnim = useRef(new Animated.Value(0)).current;
  const [statusHint, setStatusHint] = useState('Hold steady over any book page');
  const [scanError, setScanError] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  // Offline "My Living Library" + Omni Short Film state
  const [savedPages, setSavedPages] = useState<ScannedPage3D[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [isGeneratingFilm, setIsGeneratingFilm] = useState(false);
  const [filmError, setFilmError] = useState<string | null>(null);
  const [showFilm, setShowFilm] = useState(false);

  // Active 3D AR experience
  const [page3D, setPage3D] = useState<ScannedPage3D | null>(null);
  const [visualMode, setVisualMode] = useState<ArVisualMode>('model3d');
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [exploded, setExploded] = useState(false);
  const [autoSpin, setAutoSpin] = useState(true);
  const [spatialMode, setSpatialMode] = useState<SpatialMode>('vr');
  const [showLabels, setShowLabels] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1.0);
  const [simIntensity, setSimIntensity] = useState(0.75);
  const [actionPulse, setActionPulse] = useState(0);
  const [activeBeatIndex, setActiveBeatIndex] = useState(0);
  const [activeMoodColor, setActiveMoodColor] = useState('#38bdf8');
  const lastAppliedBeatRef = useRef(-1);

  // Clean Minimal HUD popovers
  const [showControls, setShowControls] = useState(false);
  const [showAskInput, setShowAskInput] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);

  // Expressive Gemini 3.8 TTS + Real-Time Gemini 3.8 Live WebSocket state
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const liveClientRef = useRef<MobileGeminiLiveClient | null>(null);
  const backendUrl = getBackendBaseUrl();
  const hasAuth = Boolean(apiKey.trim() || backendUrl);
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);

  useEffect(() => {
    loadApiKey().then((k) => {
      setApiKey(k);
      setKeyDraft(k);
      setKeyLoaded(true);
    });
    loadSavedLibrary().then(setSavedPages);
    return () => {
      liveClientRef.current?.disconnect();
      stopAllVoice();
    };
  }, []);

  const stopVoice = useCallback(async () => {
    await stopAllVoice();
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    async (text: string, page?: ScannedPage3D | null, syncBeats = false) => {
      if (!voiceEnabled || !text.trim()) return;
      const target = page ?? page3D;
      const beats = target?.storyBeats || [];
      lastAppliedBeatRef.current = -1;

      await speakExpressive({
        text,
        persona: target?.voicePersona || 'storyteller',
        rate: target?.voiceRate ?? 0.94,
        pitch: target?.voicePitch ?? 1.0,
        apiKey,
        onStart: () => setIsSpeaking(true),
        onProgress: syncBeats && beats.length > 0
          ? (progress) => {
              const idx = Math.min(beats.length - 1, Math.floor(progress * beats.length));
              if (idx !== lastAppliedBeatRef.current) {
                lastAppliedBeatRef.current = idx;
                const beat = beats[idx];
                setActiveBeatIndex(idx);
                if (beat.focusPartId) setSelectedPartId(beat.focusPartId);
                if (beat.moodColor) setActiveMoodColor(beat.moodColor);
                setExploded(Boolean(beat.exploded));
                if (beat.triggerBurst) {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  setActionPulse((c) => c + 1);
                }
              }
            }
          : undefined,
        onEnd: () => setIsSpeaking(false),
      });
    },
    [voiceEnabled, page3D, apiKey]
  );

  const openPageExperience = useCallback(
    (page: ScannedPage3D) => {
      setInstantLiftUri(null);
      setShowLibrary(false);
      setShowFilm(false);
      setFilmError(null);
      setPage3D(page);
      setVisualMode(page.preferredVisual || 'model3d');
      setSelectedPartId(page.storyBeats?.[0]?.focusPartId || null);
      setActiveBeatIndex(0);
      setActiveMoodColor(page.storyBeats?.[0]?.moodColor || page.accentColor || '#38bdf8');
      setExploded(false);
      setSpatialMode('vr');
      setShowLabels(false);
      setShowControls(false);
      setShowAskInput(false);
      setCaptionExpanded(false);
      setSimSpeed(1.0);
      setSimIntensity(0.75);
      setMessages([{ id: `intro-${Date.now()}`, role: 'tutor', text: page.summary }]);
      speak(page.summary, page, true);
    },
    [speak]
  );

  const captureAndRecognize = useCallback(async () => {
    if (inFlightRef.current || !cameraRef.current || !hasAuth) return;
    inFlightRef.current = true;
    setIsRecognizing(true);
    setScanError(null);
    setStatusHint('Lifting page into 3D…');

    try {
      const frame = await cameraRef.current.takePictureAsync({
        quality: 0.22,
        base64: true,
        shutterSound: false,
      });
      if (!frame?.base64 || !frame?.uri) return;

      // ZERO-WAIT INSTANT LIFT: immediately float the captured page off the camera while Gemini builds 3D!
      setInstantLiftUri(frame.uri);
      liftAnim.setValue(0);
      Animated.spring(liftAnim, {
        toValue: 1,
        tension: 48,
        friction: 8,
        useNativeDriver: true,
      }).start();

      const res = await autoDetectPageTo3D(frame.base64, frame.uri, apiKey);
      if (res.detected && res.page) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        const saved = await savePageToLibrary(res.page);
        loadSavedLibrary().then(setSavedPages);
        openPageExperience(saved);
      } else {
        setInstantLiftUri(null);
        setStatusHint(res.hint || 'Aim at a book page & hold steady');
      }
    } catch (err: any) {
      setInstantLiftUri(null);
      setScanError(err?.message || 'Recognition error — check API key or quota.');
    } finally {
      inFlightRef.current = false;
      setIsRecognizing(false);
    }
  }, [apiKey, liftAnim, openPageExperience]);

  const handleAnimateFilm = async () => {
    if (!page3D || isGeneratingFilm) return;
    setFilmError(null);
    if (page3D.videoUri) {
      setShowFilm(true);
      setShowControls(false);
      return;
    }
    setIsGeneratingFilm(true);
    setShowControls(false);
    try {
      const videoUri = await generatePageShortFilm(page3D, apiKey);
      await attachVideoToSavedPage(page3D.id, videoUri);
      const updated = { ...page3D, videoUri };
      setPage3D(updated);
      loadSavedLibrary().then(setSavedPages);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setShowFilm(true);
    } catch (err: any) {
      setFilmError(err?.message || 'Could not generate short film.');
    } finally {
      setIsGeneratingFilm(false);
    }
  };

  const watchEnabled = Boolean(
    permission?.granted &&
      cameraReady &&
      keyLoaded &&
      hasAuth &&
      !page3D &&
      !showKeyModal &&
      !showLibrary
  );
  const stability = usePageStabilityTrigger(watchEnabled, captureAndRecognize);

  const handleSelectPart = useCallback(
    (partId: string) => {
      if (!page3D) return;
      Haptics.selectionAsync().catch(() => {});
      setSelectedPartId(partId);
      const part = page3D.parts.find((p) => p.id === partId);
      if (!part) return;
      const reply = `${part.name} — ${part.explanation}${part.funFact ? ` ${part.funFact}` : ''}`;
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

  const handleToggleLiveSession = async () => {
    if (!page3D) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (liveStatus === 'live' || liveStatus === 'connecting') {
      liveClientRef.current?.disconnect();
      setLiveStatus('idle');
      return;
    }

    await stopVoice();
    const client = new MobileGeminiLiveClient();
    liveClientRef.current = client;
    await client.connect(page3D, apiKey, backendUrl, {
      onStatus: (st) => setLiveStatus(st),
      onTranscript: (role, text) => {
        if (!text.trim()) return;
        setMessages((prev) => [...prev, { id: `live-${Date.now()}-${Math.random()}`, role, text }]);
      },
      onHighlightPart: (partId) => setSelectedPartId(partId),
      onSceneAction: (act) => {
        if (act === 'explode') setExploded(true);
        if (act === 'assemble') setExploded(false);
      },
      onTriggerBurst: () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
        setActionPulse((c) => c + 1);
      },
    });
  };

  const handleAsk = async (raw?: string) => {
    const q = (raw ?? question).trim();
    if (!q || !page3D || isAsking) return;
    setQuestion('');
    setShowAskInput(false);
    await stopVoice();
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: q }]);

    if (liveStatus === 'live') {
      liveClientRef.current?.sendText(q);
      return;
    }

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
    liveClientRef.current?.disconnect();
    setLiveStatus('idle');
    await stopVoice();
    setPage3D(null);
    setSelectedPartId(null);
    setShowControls(false);
    setShowAskInput(false);
    setScanError(null);
    setStatusHint('Aim at the next page & hold steady');
  };

  if (!permission) return <View style={styles.container} />;

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.permissionScreen}>
        <StatusBar style="light" />
        <View style={styles.permIconWrap}>
          <Camera size={34} color="#38bdf8" />
        </View>
        <Text style={styles.permTitle}>LivingPage 3D</Text>
        <Text style={styles.permBody}>
          Point your camera at any printed book page — illustrations rise off the paper in crisp 3D while an expressive voice brings the page to life.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
          <Text style={styles.primaryBtnText}>Enable Camera</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  const activeBeatText =
    isSpeaking && page3D?.storyBeats?.[activeBeatIndex]?.text
      ? page3D.storyBeats[activeBeatIndex].text
      : messages[messages.length - 1]?.text || '';
  const latestText = activeBeatText;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar style="light" />

      {/* Live rear camera (always active for scanning, or in Desk AR mode) */}
      {(!page3D || spatialMode === 'ar') && (
        <CameraView
          ref={cameraRef}
          style={styles.fill}
          facing="back"
          onCameraReady={() => setCameraReady(true)}
        />
      )}

      {/* Full-bleed 4x MSAA Interactive 3D VR / AR Stage */}
      {page3D && !showFilm && (
        <Living3DView
          page={page3D}
          visualMode={visualMode}
          spatialMode={spatialMode}
          selectedPartId={selectedPartId}
          onTapPart={handleSelectPart}
          exploded={exploded}
          autoSpin={autoSpin}
          showLabels={showLabels}
          simSpeed={simSpeed}
          simIntensity={simIntensity}
          actionPulse={actionPulse}
          isSpeaking={isSpeaking}
          moodColor={activeMoodColor}
          beatIndex={activeBeatIndex}
        />
      )}

      {/* Story Page -> Short Animated Film Player (Gemini Omni 1.2 Flash) */}
      {page3D && showFilm && page3D.videoUri && (
        <FloatingFilmCard
          videoUri={page3D.videoUri}
          accentColor={activeMoodColor}
          onClose={() => setShowFilm(false)}
        />
      )}

      {/* Zero-Wait Instant Lift Holographic Preview while Gemini analyzes */}
      {!page3D && instantLiftUri && (
        <View style={styles.instantLiftWrap} pointerEvents="none">
          <Animated.View
            style={[
              styles.instantLiftCard,
              {
                opacity: liftAnim,
                transform: [
                  { perspective: 900 },
                  {
                    translateY: liftAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [90, -24],
                    }),
                  },
                  {
                    scale: liftAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.78, 1],
                    }),
                  },
                  { rotateX: '10deg' },
                ],
              },
            ]}
          >
            <Image source={{ uri: instantLiftUri }} style={styles.instantLiftImg} resizeMode="cover" />
            <View style={styles.instantLiftBadge}>
              <ActivityIndicator size="small" color="#38bdf8" />
              <Text style={styles.instantLiftText}>Sculpting 3D & Voice…</Text>
            </View>
          </Animated.View>
        </View>
      )}

      {/* Minimalist Floating Top Bar */}
      <SafeAreaView style={styles.topOverlay} pointerEvents="box-none">
        {page3D ? (
          <>
            <TouchableOpacity style={styles.topCircleBtn} onPress={handleScanNextPage}>
              <RefreshCw size={17} color="#fff" />
            </TouchableOpacity>

            <View style={styles.topCenterPill}>
              <Text style={styles.topTitle} numberOfLines={1}>
                {page3D.title}
              </Text>
              <View style={styles.personaRow}>
                <View style={[styles.personaDot, { backgroundColor: page3D.accentColor || '#38bdf8' }]} />
                <Text style={styles.topSub} numberOfLines={1}>
                  {page3D.voicePersona.toUpperCase()}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={styles.topCircleBtn}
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
            <TouchableOpacity style={styles.brandCapsule} onPress={() => setShowLibrary(true)}>
              <BookMarked size={14} color="#38bdf8" />
              <Text style={styles.brandText}>
                Library{savedPages.length > 0 ? ` (${savedPages.length})` : ''}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.keyCapsule, apiKey ? styles.keyCapsuleReady : null]}
              onPress={() => setShowKeyModal(true)}
            >
              <KeyRound size={13} color={apiKey ? '#34d399' : '#f8fafc'} />
              <Text style={[styles.keyText, apiKey ? { color: '#34d399' } : null]}>
                {apiKey ? 'Ready' : 'API Key'}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </SafeAreaView>

      {/* Clean Camera-Watching Pill (zero clutter!) */}
      {!page3D && (
        <View style={styles.watchHud}>
          {!apiKey ? (
            <TouchableOpacity style={styles.watchCapsule} onPress={() => setShowKeyModal(true)}>
              <KeyRound size={15} color="#38bdf8" />
              <Text style={styles.watchText}>Tap to connect Gemini API key</Text>
            </TouchableOpacity>
          ) : scanError ? (
            <TouchableOpacity style={styles.errorCapsule} onPress={captureAndRecognize}>
              <Text style={styles.errorText} numberOfLines={2}>
                {scanError}
              </Text>
              <Text style={styles.retryTag}>Retry</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.watchCapsule} onPress={captureAndRecognize} disabled={isRecognizing}>
              {isRecognizing || stability === 'settling' ? (
                <ActivityIndicator size="small" color="#38bdf8" />
              ) : (
                <View style={styles.livePulseDot} />
              )}
              <Text style={styles.watchText}>
                {isRecognizing
                  ? 'Lifting page into 3D…'
                  : stability === 'moving'
                  ? 'Point at any book page'
                  : stability === 'settling'
                  ? 'Hold steady…'
                  : statusHint}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ===================================================================
          CLEAN MINIMAL SPATIAL HUD (75% unobstructed 3D AR viewport!)
         =================================================================== */}
      {page3D && (
        <View style={styles.bottomHudWrap} pointerEvents="box-none">
          {/* Expandable Frosted Controls Popover (hidden by default so UI stays super clean!) */}
          {showControls && (
            <View style={styles.controlsPopover}>
              <View style={styles.popRow}>
                <TouchableOpacity
                  style={[styles.popChip, visualMode === 'artpop' ? styles.popChipActive : null]}
                  onPress={() => setVisualMode((m) => (m === 'model3d' ? 'artpop' : 'model3d'))}
                >
                  {visualMode === 'model3d' ? (
                    <ImageIcon size={14} color="#e2e8f0" />
                  ) : (
                    <Box size={14} color="#fff" />
                  )}
                  <Text style={styles.popChipText}>
                    {visualMode === 'model3d' ? '3D Book' : '3D Model'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.popChip, exploded ? styles.popChipActive : null]}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setExploded((v) => !v);
                  }}
                >
                  <Layers size={14} color="#fff" />
                  <Text style={styles.popChipText}>{exploded ? 'Assemble' : 'Explode'}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.popChip, showLabels ? styles.popChipActive : null]}
                  onPress={() => setShowLabels((v) => !v)}
                >
                  <Tag size={14} color="#fff" />
                  <Text style={styles.popChipText}>Labels</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.popChip, showFilm ? styles.popChipActive : null]}
                  onPress={handleAnimateFilm}
                  disabled={isGeneratingFilm}
                >
                  {isGeneratingFilm ? (
                    <ActivityIndicator size="small" color="#38bdf8" />
                  ) : (
                    <Film size={14} color="#c084fc" />
                  )}
                  <Text style={styles.popChipText}>
                    {isGeneratingFilm ? 'Animating…' : page3D.videoUri ? 'Play Film' : 'Short Film'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.popRow}>
                <TouchableOpacity
                  style={styles.popChip}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setSimSpeed((s) => (s < 0.7 ? 1.0 : s < 1.5 ? 2.0 : 0.4));
                  }}
                >
                  <Gauge size={14} color="#38bdf8" />
                  <Text style={styles.popChipText}>
                    {page3D.simulation.speedLabel} {simSpeed.toFixed(1)}x
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.popChip}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setSimIntensity((v) => (v < 0.5 ? 0.75 : v < 0.9 ? 1.0 : 0.3));
                  }}
                >
                  <Flame size={14} color="#fb923c" />
                  <Text style={styles.popChipText}>
                    {page3D.simulation.intensityLabel} {Math.round(simIntensity * 100)}%
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.popChip, spatialMode !== 'ar' ? styles.popChipActive : null]}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setSpatialMode((m) => (m === 'vr' ? 'stereo' : m === 'stereo' ? 'ar' : 'vr'));
                  }}
                >
                  <Eye size={14} color="#fff" />
                  <Text style={styles.popChipText}>
                    {spatialMode === 'vr' ? 'VR 360°' : spatialMode === 'stereo' ? 'Stereo VR' : 'Desk AR'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.popChip, liveStatus === 'live' ? styles.popChipActive : null]}
                  onPress={handleToggleLiveSession}
                >
                  <Radio size={14} color={liveStatus === 'live' ? '#fff' : '#34d399'} />
                  <Text style={styles.popChipText}>
                    {liveStatus === 'live'
                      ? 'End Live'
                      : liveStatus === 'connecting'
                      ? 'Connecting…'
                      : 'Gemini Live'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Sleek Floating Keyboard Ask Bar (only visible when tapped) */}
          {showAskInput && (
            <View style={styles.floatingAskBar}>
              <TextInput
                style={styles.floatingAskInput}
                placeholder="Ask anything about this page…"
                placeholderTextColor="#94a3b8"
                value={question}
                onChangeText={setQuestion}
                onSubmitEditing={() => handleAsk()}
                returnKeyType="send"
                autoFocus
              />
              <TouchableOpacity
                style={styles.floatingSendBtn}
                disabled={!question.trim() || isAsking}
                onPress={() => handleAsk()}
              >
                <Send size={15} color="#fff" />
              </TouchableOpacity>
            </View>
          )}

          {/* Film Generation Status / Error */}
          {(isGeneratingFilm || filmError) && (
            <View style={styles.captionCard}>
              <Text style={styles.captionText}>
                {isGeneratingFilm
                  ? 'Creating short animated film with Gemini Omni 1.2 Flash…'
                  : filmError}
              </Text>
            </View>
          )}

          {/* Cinema-Style Floating Caption Card (tap to expand/collapse) */}
          {latestText.length > 0 && !showAskInput && (
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => setCaptionExpanded((v) => !v)}
              style={styles.captionCard}
            >
              {captionExpanded ? (
                <ScrollView style={{ maxHeight: 150 }} nestedScrollEnabled>
                  <Text style={styles.captionText}>{latestText}</Text>
                </ScrollView>
              ) : (
                <Text style={styles.captionText} numberOfLines={2}>
                  {latestText}
                </Text>
              )}
            </TouchableOpacity>
          )}

          {/* Single Ultra-Clean Floating Glass Dock */}
          <View style={styles.glassDock}>
            {/* Talk / Interrupt Mic Orb */}
            <TouchableOpacity
              style={[styles.micOrb, isRecording ? styles.micOrbActive : null]}
              onPress={handleToggleMic}
              disabled={isAsking}
            >
              {isAsking ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : isRecording ? (
                <MicOff size={20} color="#fff" />
              ) : (
                <Mic size={20} color="#fff" />
              )}
            </TouchableOpacity>

            {/* Primary Simulation Action or Stop Voice */}
            {isSpeaking ? (
              <TouchableOpacity style={styles.dockPrimaryStop} onPress={stopVoice}>
                <Square size={13} color="#fff" />
                <Text style={styles.dockPrimaryText}>Stop Voice</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.dockPrimaryAction}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
                  setActionPulse((c) => c + 1);
                }}
              >
                <Zap size={15} color="#fff" />
                <Text style={styles.dockPrimaryText}>{page3D.simulation.actionLabel}</Text>
              </TouchableOpacity>
            )}

            {/* One-Tap Spatial Mode Switcher: VR 360° / Stereo VR / Desk AR */}
            <TouchableOpacity
              style={[styles.dockIconBtn, spatialMode !== 'ar' ? styles.dockIconBtnActive : null]}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setSpatialMode((m) => (m === 'vr' ? 'ar' : m === 'ar' ? 'stereo' : 'vr'));
              }}
            >
              <Eye size={17} color="#e2e8f0" />
            </TouchableOpacity>

            {/* Replay Audio + Synced AR Performance */}
            {!isSpeaking && (
              <TouchableOpacity
                style={styles.dockIconBtn}
                onPress={() => {
                  setVoiceEnabled(true);
                  speak(page3D.summary, page3D, true);
                }}
              >
                <Volume2 size={18} color="#e2e8f0" />
              </TouchableOpacity>
            )}

            {/* Type Question Toggle */}
            <TouchableOpacity
              style={[styles.dockIconBtn, showAskInput ? styles.dockIconBtnActive : null]}
              onPress={() => {
                setShowControls(false);
                setShowAskInput((v) => !v);
              }}
            >
              <MessageSquare size={17} color="#e2e8f0" />
            </TouchableOpacity>

            {/* Compact Controls Popover Toggle */}
            <TouchableOpacity
              style={[styles.dockIconBtn, showControls ? styles.dockIconBtnActive : null]}
              onPress={() => {
                setShowAskInput(false);
                setShowControls((v) => !v);
              }}
            >
              <SlidersHorizontal size={17} color="#e2e8f0" />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Offline "My Living Library" Modal */}
      <Modal visible={showLibrary} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.libraryCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>My Living Library</Text>
              <TouchableOpacity onPress={() => setShowLibrary(false)}>
                <X size={20} color="#94a3b8" />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalDesc}>
              Every page you scan is cached offline — tap any page to replay its 3D AR simulation & voice with zero API calls.
            </Text>
            {savedPages.length === 0 ? (
              <View style={styles.emptyLib}>
                <BookMarked size={28} color="#475569" />
                <Text style={styles.emptyLibText}>No scanned pages yet. Point your camera at any book!</Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={styles.libList}>
                {savedPages.map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    style={styles.libItem}
                    onPress={() => openPageExperience(item)}
                  >
                    <Image source={{ uri: item.photoUri }} style={styles.libThumb} />
                    <View style={styles.libMeta}>
                      <Text style={styles.libTitle} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={styles.libSub} numberOfLines={1}>
                        {item.voicePersona.toUpperCase()}
                        {item.videoUri ? ' · FILM READY' : ''}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.libDelBtn}
                      onPress={async () => {
                        const next = await deleteSavedPage(item.id);
                        setSavedPages(next);
                      }}
                    >
                      <Trash2 size={16} color="#94a3b8" />
                    </TouchableOpacity>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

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
              Saved securely in your device Keychain / Keystore. Powers hands-free page recognition, crisp 3D AR, and expressive Gemini 3.8 TTS reading.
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
  container: { flex: 1, backgroundColor: '#06080d' },
  fill: { flex: 1, width: '100%', height: '100%' },
  permissionScreen: {
    flex: 1,
    backgroundColor: '#06080d',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 36,
    gap: 16,
  },
  permIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: 'rgba(56,189,248,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  permTitle: { color: '#fff', fontSize: 26, fontWeight: '700', letterSpacing: -0.5 },
  permBody: { color: '#94a3b8', fontSize: 15, textAlign: 'center', lineHeight: 22 },
  primaryBtn: {
    backgroundColor: '#f43f5e',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 99,
    alignItems: 'center',
    marginTop: 6,
  },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },

  /* Minimal Top Bar */
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 42 : 10,
    gap: 10,
  },
  brandCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(10,14,23,0.68)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
  },
  brandText: { color: '#fff', fontWeight: '700', fontSize: 14, letterSpacing: -0.2 },
  keyCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(10,14,23,0.68)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
  },
  keyCapsuleReady: {
    backgroundColor: 'rgba(16,185,129,0.16)',
    borderColor: 'rgba(16,185,129,0.4)',
  },
  keyText: { color: '#f8fafc', fontWeight: '600', fontSize: 12 },
  topCircleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(10,14,23,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCenterPill: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: 'rgba(10,14,23,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 99,
  },
  topTitle: { color: '#fff', fontWeight: '700', fontSize: 14, letterSpacing: -0.1 },
  personaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  personaDot: { width: 6, height: 6, borderRadius: 3 },
  topSub: { color: '#94a3b8', fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },

  /* Camera Watching Pill */
  watchHud: {
    position: 'absolute',
    bottom: 42,
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  watchCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(10,14,23,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 99,
  },
  livePulseDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#38bdf8' },
  watchText: { color: '#f8fafc', fontSize: 14, fontWeight: '600' },
  errorCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(15,20,30,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.55)',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 18,
  },
  errorText: { color: '#fecdd3', fontSize: 12.5, flex: 1 },
  retryTag: { color: '#38bdf8', fontWeight: '700', fontSize: 13 },

  /* Minimal Floating Spatial Bottom HUD */
  bottomHudWrap: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 28 : 18,
    left: 16,
    right: 16,
    alignItems: 'center',
    gap: 10,
  },
  captionCard: {
    width: '100%',
    backgroundColor: 'rgba(10,14,23,0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  captionText: {
    color: '#f8fafc',
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '500',
    textAlign: 'center',
  },
  glassDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(10,14,23,0.84)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 99,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  micOrb: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#0ea5e9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  micOrbActive: {
    backgroundColor: '#e11d48',
  },
  dockPrimaryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#f43f5e',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 99,
  },
  dockPrimaryStop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#be123c',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 99,
  },
  dockPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 13.5 },
  dockIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockIconBtnActive: {
    backgroundColor: 'rgba(56,189,248,0.28)',
    borderWidth: 1,
    borderColor: '#38bdf8',
  },

  /* Compact Controls Popover */
  controlsPopover: {
    width: '100%',
    backgroundColor: 'rgba(10,14,23,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    borderRadius: 20,
    padding: 12,
    gap: 8,
  },
  popRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  popChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
  },
  popChipActive: {
    backgroundColor: 'rgba(244,63,94,0.25)',
    borderColor: '#f43f5e',
  },
  popChipText: { color: '#f8fafc', fontSize: 12, fontWeight: '600' },

  /* Floating Text Ask Bar */
  floatingAskBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(10,14,23,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.45)',
    borderRadius: 99,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
  },
  floatingAskInput: {
    flex: 1,
    color: '#fff',
    fontSize: 14,
    paddingVertical: 6,
  },
  floatingSendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#f43f5e',
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Settings Modal */
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5,7,12,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: '#111622',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 22,
    gap: 12,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '700' },
  modalDesc: { color: '#94a3b8', fontSize: 13.5, lineHeight: 20 },
  keyInput: {
    backgroundColor: '#1a2234',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#fff',
    fontSize: 14,
  },

  /* Zero-Wait Instant Lift Holographic Preview */
  instantLiftWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  instantLiftCard: {
    width: 245,
    height: 315,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#38bdf8',
    overflow: 'hidden',
    backgroundColor: '#090d16',
    shadowColor: '#38bdf8',
    shadowOpacity: 0.55,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 12 },
  },
  instantLiftImg: { width: '100%', height: '100%' },
  instantLiftBadge: {
    position: 'absolute',
    bottom: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(10,14,23,0.85)',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.5)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 99,
  },
  instantLiftText: { color: '#e0f2fe', fontSize: 12, fontWeight: '700' },

  /* Offline Living Library Modal */
  libraryCard: {
    width: '100%',
    backgroundColor: '#111622',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    padding: 20,
    gap: 12,
  },
  emptyLib: { alignItems: 'center', paddingVertical: 32, gap: 10 },
  emptyLibText: { color: '#64748b', fontSize: 13.5, textAlign: 'center' },
  libList: { gap: 10 },
  libItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 14,
    padding: 8,
  },
  libThumb: { width: 52, height: 64, borderRadius: 8, backgroundColor: '#1e293b' },
  libMeta: { flex: 1, gap: 3 },
  libTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  libSub: { color: '#38bdf8', fontSize: 11, fontWeight: '700', letterSpacing: 0.4 },
  libDelBtn: { padding: 8 },
});
