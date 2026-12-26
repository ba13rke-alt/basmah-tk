import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useI18n } from '../lib/appearance';
import basmahLogoIcon from '../assets/images/basmah_logo_icon_1798131019462.jpg';

export type BiometricPhase = 'idle' | 'scanning' | 'processing' | 'unlocked' | 'wave';

interface BiometricUnlockOverlayProps {
  phase: BiometricPhase;
  onCancel?: () => void;
  onWaveComplete?: () => void;
}

const SPRING_POP = { type: 'spring' as const, stiffness: 420, damping: 26 };

export const BiometricUnlockOverlay: React.FC<BiometricUnlockOverlayProps> = ({
  phase,
  onCancel,
  onWaveComplete,
}) => {
  const { t } = useI18n();

  useEffect(() => {
    if (phase === 'wave' && onWaveComplete) {
      const timer = window.setTimeout(onWaveComplete, 1150);
      return () => window.clearTimeout(timer);
    }
  }, [phase, onWaveComplete]);

  const showHud = phase === 'scanning' || phase === 'processing' || phase === 'unlocked';

  return (
    <AnimatePresence>
      {phase !== 'idle' && (
        <motion.div
          key="bio-overlay-root"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.24 }}
          className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden"
          role="dialog"
          aria-modal="true"
        >
          {/* Dim frosted backdrop during HUD phases */}
          <motion.div
            animate={{
              opacity: phase === 'wave' ? 0 : 1,
            }}
            transition={{ duration: 0.35 }}
            className="absolute inset-0 bg-[#050814]/65 backdrop-blur-md"
          />

          {/* Central Dark Biometric HUD Card matching video frames 00:01–00:06 */}
          <AnimatePresence>
            {showHud && (
              <motion.div
                key="bio-hud-card"
                initial={{ opacity: 0, scale: 0.86, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: -10 }}
                transition={SPRING_POP}
                className="relative z-20 w-[236px] min-h-[246px] rounded-[28px] bg-[#0B0F1A]/94 border border-white/10 shadow-[0_32px_90px_rgba(0,0,0,0.62)] px-6 py-7 flex flex-col items-center justify-between text-center"
              >
                <div className="relative h-28 w-28 flex items-center justify-center">
                  <AnimatePresence mode="wait">
                    {phase === 'scanning' && (
                      <motion.div
                        key="phase-scan"
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.85 }}
                        transition={{ duration: 0.22 }}
                        className="relative h-28 w-28 flex items-center justify-center"
                      >
                        {/* Ambient emerald glow */}
                        <motion.div
                          animate={{ opacity: [0.18, 0.42, 0.18], scale: [0.92, 1.06, 0.92] }}
                          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute inset-2 rounded-full bg-emerald-400/20 blur-xl"
                        />

                        {/* Face-ID wireframe + corner brackets SVG matching video 00:01–00:03 */}
                        <svg
                          viewBox="0 0 112 112"
                          className="relative z-10 h-24 w-24 text-emerald-400 drop-shadow-[0_0_10px_rgba(52,211,153,0.45)]"
                          fill="none"
                        >
                          {/* Corner brackets */}
                          <path
                            d="M12 32V20a8 8 0 0 1 8-8h12M80 12h12a8 8 0 0 1 8 8v12M100 80v12a8 8 0 0 1-8 8H80M32 100H20a8 8 0 0 1-8-8V80"
                            stroke="currentColor"
                            strokeWidth="3.2"
                            strokeLinecap="round"
                            opacity="0.9"
                          />
                          {/* Mesh oval contour */}
                          <ellipse
                            cx="56"
                            cy="56"
                            rx="23"
                            ry="29"
                            stroke="currentColor"
                            strokeWidth="1.2"
                            strokeDasharray="3 3"
                            opacity="0.65"
                          />
                          {/* Subtle inner biometric mesh lines */}
                          <path
                            d="M35 48c7-3 35-3 42 0M34 60c8 3 36 3 44 0M56 27v58M44 33c-2 16-2 30 0 46M68 33c2 16 2 30 0 46"
                            stroke="currentColor"
                            strokeWidth="0.85"
                            opacity="0.4"
                          />
                          {/* Eyes, nose & smile */}
                          <path
                            d="M44 46v5M68 46v5M56 46v13a3 3 0 0 1-3 3M46 69c3 4 17 4 20 0"
                            stroke="currentColor"
                            strokeWidth="2.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>

                        {/* Sweeping laser scan beam */}
                        <motion.div
                          initial={{ y: -38 }}
                          animate={{ y: [-36, 36, -36] }}
                          transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute z-20 left-3 right-3 h-[2px] rounded-full bg-gradient-to-r from-transparent via-emerald-300 to-transparent shadow-[0_0_12px_#34d399]"
                        />
                      </motion.div>
                    )}

                    {phase === 'processing' && (
                      <motion.div
                        key="phase-processing"
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.85 }}
                        transition={{ duration: 0.2 }}
                        className="relative h-24 w-24 flex items-center justify-center"
                      >
                        <div className="absolute inset-0 rounded-full border-2 border-emerald-500/20" />
                        <motion.div
                          animate={{ rotate: 360 }}
                          transition={{ duration: 0.95, repeat: Infinity, ease: 'linear' }}
                          className="h-24 w-24 rounded-full border-[3.5px] border-transparent border-t-emerald-400 border-r-emerald-300/70 shadow-[0_0_18px_rgba(52,211,153,0.4)]"
                        />
                        <motion.div
                          animate={{ scale: [0.9, 1.08, 0.9], opacity: [0.25, 0.55, 0.25] }}
                          transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute inset-3 rounded-full bg-gradient-to-tr from-emerald-500/20 via-transparent to-emerald-300/15"
                        />
                      </motion.div>
                    )}

                    {phase === 'unlocked' && (
                      <motion.div
                        key="phase-unlocked"
                        initial={{ scale: 0.4, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.85, opacity: 0 }}
                        transition={SPRING_POP}
                        className="relative h-24 w-24 rounded-full bg-emerald-500 flex items-center justify-center shadow-[0_0_40px_rgba(16,185,129,0.55)]"
                      >
                        <svg viewBox="0 0 56 56" className="h-14 w-14 text-white" fill="none">
                          <motion.path
                            d="M15 29.5L24.5 39L42 18"
                            stroke="currentColor"
                            strokeWidth="5.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1], delay: 0.06 }}
                          />
                        </svg>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                <div className="mt-5 space-y-2.5 w-full">
                  <AnimatePresence mode="wait">
                    <motion.p
                      key={`label-${phase}`}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      className="text-base font-bold text-white tracking-tight"
                    >
                      {phase === 'scanning'
                        ? t.auth.scanning
                        : phase === 'processing'
                          ? t.auth.processing
                          : t.auth.unlocked}
                    </motion.p>
                  </AnimatePresence>

                  <div className="h-6 flex items-center justify-center">
                    {phase === 'scanning' && onCancel && (
                      <button
                        type="button"
                        onClick={onCancel}
                        className="text-xs font-medium text-slate-400 hover:text-white transition-colors cursor-pointer px-3 py-1 rounded-full hover:bg-white/10"
                      >
                        {t.auth.cancel}
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Liquid Layered Wave Curtain Transition matching video frames 00:07–00:09 */}
          {phase === 'wave' && (
            <motion.div
              key="liquid-wave-curtain"
              initial={{ opacity: 1 }}
              animate={{ opacity: [1, 1, 0] }}
              transition={{ duration: 1.15, times: [0, 0.72, 1], ease: 'easeInOut' }}
              className="fixed inset-0 z-30 pointer-events-none overflow-hidden bg-[#0A1030]"
            >
              {/* Back luminous lavender wave */}
              <motion.svg
                viewBox="0 0 1440 900"
                preserveAspectRatio="none"
                initial={{ y: '100%' }}
                animate={{ y: '-25%' }}
                transition={{ duration: 0.78, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 w-full h-[140%]"
              >
                <path
                  d="M0,260 C260,80 560,420 880,220 C1140,60 1320,180 1440,140 L1440,900 L0,900 Z"
                  fill="#B6A8FF"
                />
              </motion.svg>

              {/* Middle vibrant cyan/violet wave */}
              <motion.svg
                viewBox="0 0 1440 900"
                preserveAspectRatio="none"
                initial={{ y: '115%' }}
                animate={{ y: '-18%' }}
                transition={{ duration: 0.84, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 w-full h-[140%]"
              >
                <path
                  d="M0,300 C320,440 620,110 960,250 C1210,350 1340,210 1440,190 L1440,900 L0,900 Z"
                  fill="#5B8EFF"
                />
              </motion.svg>

              {/* Front deep indigo brand wave */}
              <motion.svg
                viewBox="0 0 1440 900"
                preserveAspectRatio="none"
                initial={{ y: '125%' }}
                animate={{ y: '-8%' }}
                transition={{ duration: 0.88, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 w-full h-[140%]"
              >
                <path
                  d="M0,240 C360,90 740,380 1120,200 C1290,120 1390,170 1440,150 L1440,900 L0,900 Z"
                  fill="#0A1030"
                />
              </motion.svg>

              {/* Centered Brand Mark Reveal matching video frame 00:08–00:09 */}
              <motion.div
                initial={{ scale: 0.5, opacity: 0, rotate: -18 }}
                animate={{ scale: 1, opacity: 1, rotate: 0 }}
                transition={{ delay: 0.22, type: 'spring', stiffness: 320, damping: 24 }}
                className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-white"
              >
                <div className="h-28 w-28 rounded-full p-[3px] bg-gradient-to-tr from-[#6D5DFC] via-[#9B8CFF] to-[#38BDF8] shadow-[0_0_55px_rgba(56,189,248,0.48)]">
                  <div className="h-full w-full rounded-full overflow-hidden bg-[#060B21]">
                    <img
                      src={basmahLogoIcon}
                      alt={t.brand}
                      className="h-full w-full object-cover scale-[1.08]"
                      draggable={false}
                    />
                  </div>
                </div>
                <span
                  className="text-3xl font-bold tracking-tight"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {t.brand}
                </span>
              </motion.div>
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
