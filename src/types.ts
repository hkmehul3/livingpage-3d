export type PrimitiveType = 'sphere' | 'box' | 'cylinder' | 'cone' | 'torus' | 'capsule';
export type PartAnimation = 'none' | 'pulse' | 'float' | 'spin' | 'orbit' | 'bob';
export type ParticleStyle = 'rise' | 'burst' | 'flow' | 'orbit' | 'sparkle';
export type SceneAction = 'none' | 'explode' | 'assemble';

export interface BlueprintShape {
  type: PrimitiveType;
  pos: [number, number, number];
  scale: [number, number, number];
  rot: [number, number, number];
  color: string;
  emissive?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
}

export interface GeneratedPart {
  id: string;
  name: string;
  shortRole: string;
  explanation: string;
  funFact: string;
  explodeOffset: [number, number, number];
  animation: PartAnimation;
  shapes: BlueprintShape[];
}

export interface SimulationConfig {
  speedLabel: string;
  intensityLabel: string;
  actionLabel: string;
  particleStyle: ParticleStyle;
  particleColor: string;
}

export type VoicePersona = 'poet' | 'storyteller' | 'educator' | 'dramatic' | 'playful';

export interface ScannedPage3D {
  title: string;
  subtitle: string;
  mode: 'educational' | 'story';
  voicePersona: VoicePersona;
  voiceRate: number;
  voicePitch: number;
  summary: string;
  accentColor: string;
  simulation: SimulationConfig;
  parts: GeneratedPart[];
  suggestedQuestions: string[];
  photoUri: string;
}

export interface TutorMessage {
  id: string;
  role: 'user' | 'tutor';
  text: string;
  highlightPartId?: string | null;
}
