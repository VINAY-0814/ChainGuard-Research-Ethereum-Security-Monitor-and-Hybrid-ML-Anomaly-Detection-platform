import { useEffect, useRef } from 'react';

interface ParticleNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hue: string;
  phase: number;
  isCube: boolean;
}

interface DataPulse {
  fromIdx: number;
  toIdx: number;
  progress: number;
  speed: number;
  color: string;
}

/**
 * Full-screen 60fps HTML5 Canvas video-style background animation featuring
 * drifting isometric blockchain cubes, teal/cyan/gold neural links, and
 * deep emerald-obsidian atmospheric lighting.
 */
export function BackgroundVideoAnimation() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', handleResize);

    const nodeCount = Math.min(44, Math.max(24, Math.floor((width * height) / 36000)));
    const palette = ['#2dd4bf', '#06b6d4', '#10b981', '#38bdf8', '#f59e0b'];
    const nodes: ParticleNode[] = Array.from({ length: nodeCount }, (_, i) => ({
      x: ((i * 197) % 1000) / 1000 * width,
      y: ((i * 313) % 1000) / 1000 * height,
      vx: (((i % 7) - 3) * 0.08) || 0.11,
      vy: ((((i * 3) % 7) - 3) * 0.07) || -0.09,
      radius: i % 5 === 0 ? 5.5 : 2.2 + (i % 3),
      hue: palette[i % palette.length],
      phase: i * 0.65,
      isCube: i % 5 === 0,
    }));

    const pulses: DataPulse[] = [];
    let rafId = 0;
    let tick = 0;

    const drawIsometricCube = (x: number, y: number, size: number, color: string, alpha: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = alpha;

      // Top diamond
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.9, -size * 0.45);
      ctx.lineTo(0, 0.08 * size);
      ctx.lineTo(-size * 0.9, -size * 0.45);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      // Left face
      ctx.beginPath();
      ctx.moveTo(-size * 0.9, -size * 0.45);
      ctx.lineTo(0, 0.08 * size);
      ctx.lineTo(0, size * 1.02);
      ctx.lineTo(-size * 0.9, size * 0.48);
      ctx.closePath();
      ctx.fillStyle = 'rgba(13, 74, 82, 0.58)';
      ctx.fill();

      // Right face
      ctx.beginPath();
      ctx.moveTo(size * 0.9, -size * 0.45);
      ctx.lineTo(0, 0.08 * size);
      ctx.lineTo(0, size * 1.02);
      ctx.lineTo(size * 0.9, size * 0.48);
      ctx.closePath();
      ctx.fillStyle = 'rgba(6, 95, 70, 0.52)';
      ctx.fill();

      ctx.strokeStyle = 'rgba(94, 234, 212, 0.42)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.restore();
    };

    const drawFrame = () => {
      tick += 0.016;
      ctx.clearRect(0, 0, width, height);

      // Volumetric teal, emerald, and warm amber ambient blooms
      const g1 = ctx.createRadialGradient(width * 0.62, height * 0.14, 10, width * 0.62, height * 0.14, width * 0.44);
      g1.addColorStop(0, 'rgba(20, 184, 166, 0.20)');
      g1.addColorStop(0.5, 'rgba(6, 182, 212, 0.08)');
      g1.addColorStop(1, 'rgba(4, 10, 14, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      const g2 = ctx.createRadialGradient(width * 0.91, height * 0.18, 5, width * 0.91, height * 0.18, width * 0.28);
      g2.addColorStop(0, 'rgba(245, 158, 11, 0.15)');
      g2.addColorStop(1, 'rgba(4, 10, 14, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, width, height);

      const g3 = ctx.createRadialGradient(width * 0.88, height * 0.88, 10, width * 0.88, height * 0.88, width * 0.34);
      g3.addColorStop(0, 'rgba(16, 185, 129, 0.20)');
      g3.addColorStop(0.5, 'rgba(6, 182, 212, 0.08)');
      g3.addColorStop(1, 'rgba(4, 10, 14, 0)');
      ctx.fillStyle = g3;
      ctx.fillRect(0, 0, width, height);

      if (!prefersReduced) {
        for (const n of nodes) {
          n.x += n.vx;
          n.y += n.vy;
          if (n.x < -30) n.x = width + 30;
          if (n.x > width + 30) n.x = -30;
          if (n.y < -30) n.y = height + 30;
          if (n.y > height + 30) n.y = -30;
        }
      }

      const maxDist = 210;
      const links: Array<[number, number, number]> = [];

      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const dx = nodes[i].x - nodes[j].x;
          const dy = nodes[i].y - nodes[j].y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const alpha = (1 - dist / maxDist) * 0.22;
            ctx.beginPath();
            ctx.moveTo(nodes[i].x, nodes[i].y);
            ctx.lineTo(nodes[j].x, nodes[j].y);
            ctx.strokeStyle = `rgba(45, 212, 191, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
            links.push([i, j, dist]);
          }
        }
      }

      if (!prefersReduced && pulses.length < 14 && links.length > 0 && Math.random() < 0.08) {
        const pick = links[Math.floor(Math.random() * links.length)];
        pulses.push({
          fromIdx: pick[0],
          toIdx: pick[1],
          progress: 0,
          speed: 0.012 + Math.random() * 0.015,
          color: Math.random() > 0.35 ? '#2dd4bf' : '#fbbf24',
        });
      }

      for (let p = pulses.length - 1; p >= 0; p--) {
        const pulse = pulses[p];
        pulse.progress += pulse.speed;
        if (pulse.progress >= 1) {
          pulses.splice(p, 1);
          continue;
        }
        const a = nodes[pulse.fromIdx];
        const b = nodes[pulse.toIdx];
        const px = a.x + (b.x - a.x) * pulse.progress;
        const py = a.y + (b.y - a.y) * pulse.progress;
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = pulse.color;
        ctx.fill();
      }

      for (const n of nodes) {
        const glowAlpha = 0.38 + 0.22 * Math.sin(tick * 1.4 + n.phase);
        if (n.isCube) {
          drawIsometricCube(n.x, n.y, n.radius * 2.1, n.hue, glowAlpha);
        } else {
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
          ctx.fillStyle = n.hue;
          ctx.globalAlpha = glowAlpha;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // Bottom-right isometric cubes motif in emerald/teal/gold
      const baseCx = width * 0.9;
      const baseCy = height * 0.87;
      const floatY = prefersReduced ? 0 : Math.sin(tick * 1.1) * 5;
      drawIsometricCube(baseCx - 48, baseCy - 18 + floatY, 15, '#14b8a6', 0.45);
      drawIsometricCube(baseCx + 10, baseCy + 14 - floatY * 0.7, 18, '#06b6d4', 0.5);
      drawIsometricCube(baseCx + 42, baseCy - 36 + floatY * 0.5, 13, '#f59e0b', 0.42);

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();

    return () => {
      window.removeEventListener('resize', handleResize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-0"
    />
  );
}
