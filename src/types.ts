export type PrimitiveType =
  | 'sphere'
  | 'box'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'capsule'
  | 'tube'
  | 'ring'
  | 'octahedron'
  | 'dodecahedron';

export type PartAnimation = 'none' | 'pulse' | 'float' | 'spin' | 'orbit' | 'bob';
export type ParticleStyle = 'rise' | 'burst' | 'flow' | 'orbit' | 'sparkle';
export type SceneAction = 'none' | 'explode' | 'assemble';
export type VoicePersona = 'poet' | 'storyteller' | 'educator' | 'dramatic' | 'playful';
export type ArVisualMode = 'model3d' | 'artpop';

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
  /** Used when type === 'tube' for smooth organic curves (vines, vessels, rivers, rings, tails) */
  points?: [number, number, number][];
  radius?: number;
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

export interface StoryBeat {
  text: string;
  focusPartId: string | null;
  moodColor: string;
  exploded: boolean;
  triggerBurst: boolean;
}

export interface ScannedPage3D {
  title: string;
  subtitle: string;
  mode: 'educational' | 'story';
  preferredVisual: ArVisualMode;
  voicePersona: VoicePersona;
  voiceRate: number;
  voicePitch: number;
  summary: string;
  storyBeats: StoryBeat[];
  accentColor: string;
  simulation: SimulationConfig;
  parts: GeneratedPart[];
  suggestedQuestions: string[];
  photoUri: string;
}

export interface ProjectedLabel {
  id: string;
  name: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface TutorMessage {
  id: string;
  role: 'user' | 'tutor';
  text: string;
  highlightPartId?: string | null;
}
