import { useEffect, useRef, useState } from 'react';
import { Accelerometer } from 'expo-sensors';

export type StabilityState = 'moving' | 'settling' | 'ready';

/**
 * Hands-free accelerometer page-turn detector:
 * - Armed on mount AND whenever the user moves the phone to a new page.
 * - Once held steady for ~1.1s, fires `onSteady()` ONCE (uses 0 API calls while sitting still!).
 */
export function usePageStabilityTrigger(enabled: boolean, onSteady: () => void): StabilityState {
  const [state, setState] = useState<StabilityState>('settling');
  const onSteadyRef = useRef(onSteady);
  onSteadyRef.current = onSteady;

  useEffect(() => {
    if (!enabled) return;

    let armed = true; // Auto-scan once on initial aim
    let steadySince: number | null = Date.now();
    let prev = { x: 0, y: 0, z: 0 };
    let hasPrev = false;

    Accelerometer.setUpdateInterval(120);
    const sub = Accelerometer.addListener(({ x, y, z }) => {
      if (!hasPrev) {
        prev = { x, y, z };
        hasPrev = true;
        return;
      }

      const delta = Math.abs(x - prev.x) + Math.abs(y - prev.y) + Math.abs(z - prev.z);
      prev = { x, y, z };
      const now = Date.now();

      if (delta > 0.16) {
        // User moved the phone to a new page -> re-arm!
        armed = true;
        steadySince = null;
        setState('moving');
      } else if (delta < 0.085 && armed) {
        if (steadySince === null) {
          steadySince = now;
          setState('settling');
        } else if (now - steadySince >= 1150) {
          armed = false;
          steadySince = null;
          setState('ready');
          onSteadyRef.current();
        }
      }
    });

    return () => {
      sub.remove();
    };
  }, [enabled]);

  return state;
}
