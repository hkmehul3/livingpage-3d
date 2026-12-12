import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { X } from 'lucide-react-native';

interface FloatingFilmCardProps {
  videoUri: string;
  accentColor: string;
  onClose: () => void;
}

export const FloatingFilmCard: React.FC<FloatingFilmCardProps> = ({
  videoUri,
  accentColor,
  onClose,
}) => {
  const player = useVideoPlayer(videoUri, (p) => {
    p.loop = true;
    p.play();
  });

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <View style={[styles.card, { borderColor: accentColor || '#38bdf8' }]}>
        <VideoView
          style={styles.video}
          player={player}
          contentFit="cover"
          nativeControls={false}
        />
        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
          <X size={16} color="#fff" />
          <Text style={styles.closeText}>Back to 3D</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 120,
    paddingHorizontal: 22,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    aspectRatio: 3 / 4,
    borderRadius: 24,
    borderWidth: 2,
    overflow: 'hidden',
    backgroundColor: '#090d16',
    shadowColor: '#38bdf8',
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  video: {
    width: '100%',
    height: '100%',
  },
  closeBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(10,14,23,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
  },
  closeText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
});
