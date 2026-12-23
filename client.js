window.__ModuleLoader__.load({
  id: 'dsh-face-pet',
  factory(require) {
    const React = require('react');
    let ReactDOM = null;
    try { ReactDOM = require('react-dom'); } catch (e) { ReactDOM = null; }
    const createPortal = ReactDOM && typeof ReactDOM.createPortal === 'function' ? ReactDOM.createPortal : null;
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    const AVATAR_SIZE = 30;
    const PET_W = 92;
    const PET_H = 100;
    const CARD_W = 340;
    const CARD_EST_H = 250;
    const CLICK_GAP_MS = 450;          // 相邻两击间隔 ≤ 450ms 属于同一连击序列
    const CLICK_ACTION_LOCK_MS = 650;  // 双击赶走 / 三连点回家刚触发后的离场瞬间，后续点击不再排队
    const HOME_EPS = 24;               // 距右下角 base ≤24px 视为「已经在 base」
    const SCAN_TTL_MS = 800;           // 空白扫描缓存有效期（窗口尺寸变化时立即失效）

    // ---------------- expressions ----------------
    const BASE = {
      eyeOpen: 1, arc: 0, pupil: 1, gazeX: 0, gazeY: 0,
      browIn: 0, browOut: 0, browRaise: 0,
      beakOpen: 0, blush: 0, tilt: 0, lift: 0, bounce: 0, thinking: 0, zzz: 0, ruffle: 0, branch: 1, grip: 1, bob: 0,
    };

    // Hedwig palette: amber eyes by default; mood shifts the iris/glow accent.
    const EMO = {
      neutral:   { name: '中性', color: '#ffc83d', hint: '待机中',     p: {} },
      happy:     { name: '开心', color: '#ffd166', hint: '心情不错',   p: { arc: 1, blush: 0.8, lift: -1.5, beakOpen: 0.35, browRaise: 1 } },
      think:     { name: '思考', color: '#c3a6ff', hint: '正在想…',    p: { gazeX: 0.6, gazeY: -0.65, pupil: 0.9, tilt: 0.05, thinking: 1, browRaise: 0.6 } },
      surprised: { name: '惊讶', color: '#ff9ad5', hint: '哇，好多！',  p: { eyeOpen: 1.3, pupil: 0.6, browRaise: 3, beakOpen: 1, lift: -2 } },
      confused:  { name: '困惑', color: '#c4a0ff', hint: '有点晕…',    p: { tilt: -0.12, browIn: -1.6, browOut: 1.6, gazeX: -0.4, gazeY: 0.15, beakOpen: 0.15 } },
      sorry:     { name: '抱歉', color: '#8fb4ff', hint: '让我缓缓',   p: { eyeOpen: 0.85, gazeY: 0.55, browIn: -2.6, browOut: 1.4, browRaise: -1, beakOpen: 0.05, blush: 0.35, lift: 1.2 } },
      focus:     { name: '专注', color: '#7df2b8', hint: '埋头干活中', p: { eyeOpen: 0.55, browIn: 2.0, browOut: -0.6, browRaise: 0.4, pupil: 0.95, beakOpen: 0 } },
      cheer:     { name: '加油', color: '#ffb347', hint: '冲鸭！',     p: { eyeOpen: 1.05, browRaise: 1.6, beakOpen: 0.85, bounce: 1, blush: 0.55, lift: -1.5 } },
      sleepy:    { name: '困了', color: '#9fb0c9', hint: '吃饱了…zZ',  p: { eyeOpen: 0.24, gazeY: 0.3, tilt: 0.08, lift: 2, zzz: 1, beakOpen: 0.3 } },
    };
    const ORDER = ['neutral', 'happy', 'think', 'surprised', 'confused', 'sorry', 'focus', 'cheer', 'sleepy'];

    function hexRgb(hex) {
      const v = parseInt(hex.slice(1), 16);
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    }

    function fmtTokens(n) {
      if (!isFinite(n) || n <= 0) return '0';
      if (n >= 1e8) return (n / 1e8).toFixed(1) + ' 亿';
      if (n >= 1e4) return (n / 1e4).toFixed(1) + ' 万';
      return String(Math.round(n));
    }

    function fmtDur(ms) {
      const s = Math.max(0, Math.round((ms || 0) / 1000));
      if (s < 60) return s + ' 秒';
      const m = Math.floor(s / 60);
      const ss = s % 60;
      return ss ? (m + ' 分 ' + ss + ' 秒') : (m + ' 分');
    }

    // ---------------- cost estimation (ported from dsh-cost-meter, MIT) ----------------
    // 官方 CNY 价目（元 / 1M tokens，2026-12-23 核对）：只做本地估算，不是账单。
    // Flash：空闲 cacheHit 0.02 / cacheMiss 1 / output 4；Pro：0.15 / 4.5 / 13.5；高峰 ×2。
    // 历史会话不回溯旧价（Flash 2026-09-10 之前的旧价不另设）；cacheWrite 按 cacheHit 价计。
    const PRICE_TABLE_CNY = {
      flash: { tier: 'flash', cacheHit: 0.02, cacheMiss: 1, output: 4 },
      pro: { tier: 'pro', cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 },
    };
    const PRICED_MODELS = {
      'deepseek-flash': 'flash',
      'deepseek-v4.1-flash': 'flash',
      'deepseek-v4-flash': 'flash',
      'deepseek-v4-flash-vision-exp': 'flash',
      'deepseek-v4-pro': 'pro',
    };
    const PRICED_PROVIDER = 'deepseek-official';
    const PEAK_EFFECTIVE_AT = Date.parse('2026-08-01T00:00:00Z');
    const WEEKEND_OFFPEAK_EFFECTIVE_AT = Date.parse('2026-08-22T16:00:00Z');
    // 北京时间工作日 09:00–12:00、14:00–18:00；周六日与法定节假日常闲。
    const PEAK_WINDOWS_BJ = [{ start: 9, end: 12 }, { start: 14, end: 18 }];
    const PEAK_HOLIDAYS = [
      '2026-09-25', '2026-09-26', '2026-09-27',
      '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
      '2026-10-05', '2026-10-06', '2026-10-07',
    ];
    const PEAK_MULTIPLIER = 2;
    const BEIJING_OFFSET_MS = 8 * 3600000;
    const DAY_MS = 86400000;
    const MINUTE_MS = 60000;

    function modelInfo(model) {
      // 接受 'deepseek-flash' 或 { provider, model }；纯字符串按 DeepSeek 官方渠道处理。
      if (!model) return null;
      if (typeof model === 'string') return { provider: PRICED_PROVIDER, model: model };
      if (typeof model === 'object') {
        const ms = model.modelSelection || model;
        const name = ms.model || ms.id || null;
        if (!name) return null;
        const provider = ms.provider || PRICED_PROVIDER;
        if (provider !== PRICED_PROVIDER) return null;
        return { provider: provider, model: name };
      }
      return null;
    }

    // 模型 → 当前基础（空闲）单价；未知模型 / 非 deepseek-official → null。
    function priceForModel(model) {
      const info = modelInfo(model);
      if (!info || info.provider !== PRICED_PROVIDER) return null;
      const tier = PRICED_MODELS[info.model];
      if (!tier) return null;
      const p = PRICE_TABLE_CNY[tier];
      return { tier: p.tier, cacheHit: p.cacheHit, cacheMiss: p.cacheMiss, output: p.output };
    }

    function beijingParts(atMs) {
      const ms = Number(atMs);
      const day = Math.floor((ms + BEIJING_OFFSET_MS) / DAY_MS);
      const weekday = ((day + 4) % 7 + 7) % 7; // 0=周日 … 6=周六（1970-01-01 是周四）
      const shifted = new Date(ms + BEIJING_OFFSET_MS);
      return {
        day: day,
        weekday: weekday,
        key: new Date(day * DAY_MS).toISOString().slice(0, 10),
        hour: shifted.getUTCHours(),
        minute: shifted.getUTCMinutes(),
      };
    }

    function isPeakAt(atMs) {
      const ms = Number(atMs);
      if (!isFinite(ms) || ms < PEAK_EFFECTIVE_AT) return false;
      const bp = beijingParts(ms);
      // 周末 / 法定节假日常闲（2026-08-22T16:00Z 起生效；此前周末仍按旧峰谷规则）。
      if (ms >= WEEKEND_OFFPEAK_EFFECTIVE_AT) {
        if (bp.weekday === 0 || bp.weekday === 6) return false;
        if (PEAK_HOLIDAYS.indexOf(bp.key) >= 0) return false;
      }
      for (let i = 0; i < PEAK_WINDOWS_BJ.length; i++) {
        if (bp.hour >= PEAK_WINDOWS_BJ[i].start && bp.hour < PEAK_WINDOWS_BJ[i].end) return true;
      }
      return false;
    }

    function pad2(n) { return n < 10 ? '0' + n : String(n); }

    // 把某个时刻格式化为北京时间；与参照时刻同一天只写 HH:MM，跨天写「M月D日 HH:MM」。
    function beijingClockLabel(atMs, refMs) {
      const bp = beijingParts(atMs);
      const rp = beijingParts(refMs);
      const hm = pad2(bp.hour) + ':' + pad2(bp.minute);
      if (bp.day === rp.day) return hm;
      const d = new Date(bp.day * DAY_MS);
      return (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日 ' + hm;
    }

    let phaseMemoKey = NaN;
    let phaseMemoVal = null;
    // 当前峰谷状态 + 下一次切换时刻（北京时间整点/零点；最长向前扫 15 天覆盖长假）。
    function peakPhaseAt(atMs) {
      const ms = Number(atMs);
      const key = Math.floor(ms / MINUTE_MS);
      if (key === phaseMemoKey && phaseMemoVal) return phaseMemoVal;
      const cur = isPeakAt(ms);
      let next = NaN;
      const limit = ms + 15 * DAY_MS;
      for (let t = key * MINUTE_MS + MINUTE_MS; t <= limit; t += MINUTE_MS) {
        if (isPeakAt(t) !== cur) { next = t; break; }
      }
      if (!isFinite(next)) next = ms + MINUTE_MS;
      phaseMemoKey = key;
      phaseMemoVal = {
        peak: cur,
        nextChangeAt: next,
        nextPeak: !cur,
        nextLabel: beijingClockLabel(next, ms),
      };
      return phaseMemoVal;
    }

    function normToken(v) {
      const n = Number(v);
      return isFinite(n) && n > 0 ? n : 0;
    }

    function normalizeTokens(tokens) {
      const t = tokens || {};
      return {
        uncachedInputTokens: normToken(t.uncachedInputTokens !== undefined ? t.uncachedInputTokens : t.uncachedInput),
        cacheReadTokens: normToken(t.cacheReadTokens !== undefined ? t.cacheReadTokens : t.cacheRead),
        cacheWriteTokens: normToken(t.cacheWriteTokens !== undefined ? t.cacheWriteTokens : t.cacheWrite),
        outputTokens: normToken(t.outputTokens !== undefined ? t.outputTokens : t.output),
      };
    }

    function tokenTotal(tokens) {
      const t = normalizeTokens(tokens);
      return t.uncachedInputTokens + t.cacheReadTokens + t.cacheWriteTokens + t.outputTokens;
    }

    // cost = uncachedInput/1e6*cacheMiss + (cacheRead+cacheWrite)/1e6*cacheHit + output/1e6*output；高峰 ×2。
    // 返回 { cost, cacheSaved, hitRate, peak, ... }；模型不可计价 → null。
    function estimateCost(tokens, model, atMs) {
      const price = priceForModel(model);
      if (!price) return null;
      const t = normalizeTokens(tokens);
      const peak = isPeakAt(atMs === undefined ? Date.now() : atMs);
      const mult = peak ? PEAK_MULTIPLIER : 1;
      const uncachedInputCost = t.uncachedInputTokens / 1e6 * price.cacheMiss * mult;
      const cacheReadCost = t.cacheReadTokens / 1e6 * price.cacheHit * mult;
      const cacheWriteCost = t.cacheWriteTokens / 1e6 * price.cacheHit * mult;
      const outputCost = t.outputTokens / 1e6 * price.output * mult;
      const cost = uncachedInputCost + cacheReadCost + cacheWriteCost + outputCost;
      // 缓存省下：仅统计缓存读取（cacheWrite 按 cacheHit 计费，不另算省下）。
      const cacheSaved = t.cacheReadTokens / 1e6 * (price.cacheMiss - price.cacheHit) * mult;
      const inputTotal = t.uncachedInputTokens + t.cacheReadTokens + t.cacheWriteTokens;
      // 命中率口径（与 dsh-cost-meter 一致）：cacheRead / (uncachedInput + cacheRead + cacheWrite)。
      const hitRate = inputTotal > 0 ? t.cacheReadTokens / inputTotal : null;
      return {
        cost: cost,
        cacheSaved: cacheSaved,
        hitRate: hitRate,
        peak: peak,
        multiplier: mult,
        tier: price.tier,
        totalTokens: t.uncachedInputTokens + t.cacheReadTokens + t.cacheWriteTokens + t.outputTokens,
        uncachedInputCost: uncachedInputCost,
        cacheReadCost: cacheReadCost,
        cacheWriteCost: cacheWriteCost,
        outputCost: outputCost,
        buckets: t,
      };
    }

    function fmtCny(v) {
      const n = Number(v);
      return '¥' + (isFinite(n) ? n : 0).toFixed(2);
    }

    // 把信息卡要显示的花费摘要一次算好（纯函数；测试可传固定 atMs）。
    function summarizeCost(snap, atMs) {
      const now = atMs === undefined ? Date.now() : atMs;
      const s = (snap && snap.data) || { ok: false };
      const agg = (snap && snap.agg) || null;
      const phase = peakPhaseAt(now);
      const phaseText = phase.peak
        ? ('当前高峰价（' + phase.nextLabel + ' 后空闲）')
        : ('当前空闲价（' + phase.nextLabel + ' 高峰）');
      const est = s.ok ? estimateCost(s.tokens || {}, { provider: s.provider, model: s.model }, now) : null;
      let costLine;
      if (!s.ok) costLine = '估算花费：未读到会话数据';
      else if (!est) costLine = '估算花费：未计价（非 DeepSeek 官方模型或模型未知）';
      else costLine = '估算花费 ≈ ' + fmtCny(est.cost) + ' · ' + phaseText;
      let cacheLine = null;
      if (est) {
        cacheLine = est.hitRate === null
          ? '缓存命中 — · 省下 ≈ ¥0.00'
          : '缓存命中 ' + (est.hitRate * 100).toFixed(1) + '% · 省下 ≈ ' + fmtCny(est.cacheSaved);
      }
      const rawCost = agg && isFinite(Number(agg.cost)) ? Number(agg.cost) : 0;
      const unpriced = agg ? Math.max(0, Math.round(Number(agg.unpriced) || 0)) : 0;
      const totalCost = rawCost > 0 ? rawCost : 0;
      const totalLine = '本机累计 ≈ ' + fmtCny(totalCost) + (unpriced > 0 ? '（' + unpriced + ' 个会话未计价）' : '');
      return {
        at: now,
        priced: !!est,
        model: s.model || null,
        provider: s.provider || null,
        tier: est ? est.tier : null,
        sessionCost: est ? est.cost : null,
        cacheHitRate: est ? est.hitRate : null,
        cacheSaved: est ? est.cacheSaved : null,
        totalCost: totalCost,
        totalPriced: agg ? Math.max(0, Math.round(Number(agg.priced) || 0)) : 0,
        totalUnpriced: unpriced,
        peak: phase.peak,
        nextChangeAt: phase.nextChangeAt,
        nextLabel: phase.nextLabel,
        phaseText: phaseText,
        costLine: costLine,
        cacheLine: cacheLine,
        totalLine: totalLine,
      };
    }

    // ---------------- Hedwig face, drawn in head-local coordinates ----------------
    function drawOwlFace(g, cur, clr, blink, gz) {
      const cr = Math.round(clr[0]), cg = Math.round(clr[1]), cb = Math.round(clr[2]);

      // ear tufts
      const tuftG = g.createLinearGradient(0, -32, 0, -8);
      tuftG.addColorStop(0, '#ffffff'); tuftG.addColorStop(1, '#dcd6ee');
      for (const side of [-1, 1]) {
        g.save();
        g.scale(side, 1);
        g.fillStyle = tuftG;
        g.beginPath();
        g.moveTo(21, -10);
        g.quadraticCurveTo(27, -20, 25, -30);
        g.quadraticCurveTo(17, -26, 10, -17);
        g.closePath(); g.fill();
        g.strokeStyle = 'rgba(110,100,140,0.45)'; g.lineWidth = 0.9; g.stroke();
        g.fillStyle = 'rgba(105,100,130,0.45)';
        g.beginPath(); g.moveTo(25, -30); g.quadraticCurveTo(23.5, -25, 21.5, -22); g.quadraticCurveTo(23.5, -25, 25, -30); g.closePath(); g.fill();
        g.restore();
      }

      // snowy head
      const headG = g.createLinearGradient(-20, -22, 22, 24);
      headG.addColorStop(0, '#ffffff'); headG.addColorStop(0.55, '#f7f5ff'); headG.addColorStop(1, '#c9c2e4');
      g.fillStyle = headG;
      g.beginPath(); g.ellipse(0, 0, 25, 23, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(80,70,120,0.4)'; g.lineWidth = 1.1; g.stroke();

      // facial disc: two white lobes
      g.fillStyle = 'rgba(255,253,248,0.95)';
      for (const ex of [-10.2, 10.2]) {
        g.beginPath(); g.ellipse(ex, 0.5, 11.6, 12.6, 0, 0, Math.PI * 2); g.fill();
      }
      g.strokeStyle = 'rgba(140,130,170,0.35)'; g.lineWidth = 0.7;
      for (const ex of [-10.2, 10.2]) {
        g.beginPath(); g.ellipse(ex, 0.5, 11.6, 12.6, 0, 0, Math.PI * 2); g.stroke();
      }

      // forehead feathers (snowy owl speckles)
      g.strokeStyle = 'rgba(120,110,150,0.55)'; g.lineWidth = 1.2; g.lineCap = 'round';
      for (const p of [[-5, -18], [0, -20], [5, -18]]) {
        g.beginPath(); g.moveTo(p[0] - 1.8, p[1] + 1.6); g.lineTo(p[0], p[1]); g.lineTo(p[0] + 1.8, p[1] + 1.6); g.stroke();
      }

      // brows
      const browY = -13.5 - cur.browRaise;
      g.strokeStyle = '#6a6382'; g.lineWidth = 2.3; g.lineCap = 'round';
      for (const side of [-1, 1]) {
        const x1 = side * 19.5, x2 = side * 7.5;
        g.beginPath();
        g.moveTo(x1, browY + cur.browOut);
        g.quadraticCurveTo((x1 + x2) / 2, browY - 1.8, x2, browY + cur.browIn);
        g.stroke();
      }

      // eyes
      const gx = Math.max(-1, Math.min(1, cur.gazeX + gz.x));
      const gy = Math.max(-1, Math.min(1, cur.gazeY + gz.y));
      for (const ex of [-10.2, 10.2]) {
        if (cur.arc < 0.99) {
          g.save();
          g.globalAlpha = 1 - cur.arc;
          const open = Math.max(0.08, cur.eyeOpen * (1 - blink * 0.93));
          const rx = 8.3, ry = 8.8 * open;
          const eg = g.createRadialGradient(ex, -ry * 0.3, 1, ex, 0, 9.5);
          eg.addColorStop(0, '#ffffff'); eg.addColorStop(1, '#f3f0fa');
          g.fillStyle = eg;
          g.beginPath(); g.ellipse(ex, 0, rx, ry, 0, 0, Math.PI * 2); g.fill();
          g.strokeStyle = 'rgba(70,55,100,0.6)'; g.lineWidth = 1.1; g.stroke();

          g.save();
          g.beginPath(); g.ellipse(ex, 0, rx, ry, 0, 0, Math.PI * 2); g.clip();
          const ir = 7.1 * cur.pupil;
          const ix = ex + gx * rx * 0.38;
          const iy = gy * ry * 0.38;
          const ig = g.createRadialGradient(ix, iy - ir * 0.2, ir * 0.1, ix, iy, ir);
          ig.addColorStop(0, 'rgb(' + Math.min(255, cr + 90) + ',' + Math.min(255, cg + 90) + ',' + Math.min(255, cb + 90) + ')');
          ig.addColorStop(0.55, 'rgb(' + cr + ',' + cg + ',' + cb + ')');
          ig.addColorStop(1, 'rgb(' + Math.round(cr * 0.4) + ',' + Math.round(cg * 0.4) + ',' + Math.round(cb * 0.4) + ')');
          g.fillStyle = ig;
          g.beginPath(); g.arc(ix, iy, ir, 0, Math.PI * 2); g.fill();
          g.fillStyle = '#161020';
          g.beginPath(); g.arc(ix, iy, ir * 0.45, 0, Math.PI * 2); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.95)';
          g.beginPath(); g.arc(ix - ir * 0.3, iy - ir * 0.34, ir * 0.24, 0, Math.PI * 2); g.fill();
          g.restore();
          g.restore();
        }
        if (cur.arc > 0.005) {
          g.save();
          g.globalAlpha = cur.arc;
          g.strokeStyle = '#6b5a1f'; g.lineWidth = 2.6; g.lineCap = 'round';
          g.beginPath();
          g.moveTo(ex - 5.8, 2.2);
          g.quadraticCurveTo(ex, -6.4, ex + 5.8, 2.2);
          g.stroke();
          g.restore();
        }
      }

      // dark hooked beak
      const bOpen = cur.beakOpen;
      if (bOpen > 0.05) {
        g.fillStyle = '#2a1735';
        g.beginPath(); g.ellipse(0, 12.3, 2.4 + 2.0 * bOpen, 1.0 + 3.8 * bOpen, 0, 0, Math.PI * 2); g.fill();
      }
      const beakG = g.createLinearGradient(0, 8, 0, 17);
      beakG.addColorStop(0, '#5a5570'); beakG.addColorStop(1, '#2f2b42');
      g.fillStyle = beakG;
      g.beginPath();
      g.moveTo(-4.3, 8.6);
      g.lineTo(4.3, 8.6);
      g.quadraticCurveTo(1.8, 13.6, 0, 16.6 - 1.8 * bOpen);
      g.quadraticCurveTo(-1.8, 13.6, -4.3, 8.6);
      g.closePath(); g.fill();
      if (bOpen > 0.05) {
        g.beginPath();
        g.moveTo(-2.6, 12.4 + 2.4 * bOpen);
        g.lineTo(2.6, 12.4 + 2.4 * bOpen);
        g.lineTo(0, 16.0 + 3.4 * bOpen);
        g.closePath(); g.fill();
      }

      // blush
      if (cur.blush > 0.02) {
        for (const cx of [-17.5, 17.5]) {
          const rg = g.createRadialGradient(cx, 10.5, 0.5, cx, 10.5, 6);
          rg.addColorStop(0, 'rgba(255,120,150,' + (0.62 * cur.blush).toFixed(3) + ')');
          rg.addColorStop(1, 'rgba(255,120,150,0)');
          g.fillStyle = rg;
          g.beginPath(); g.arc(cx, 10.5, 6, 0, Math.PI * 2); g.fill();
        }
      }
    }
    // ---------------- avatar medallion ----------------
    const STAR_POS = [[18,26,0.9],[80,22,0.8],[84,38,0.6],[16,52,0.55],[74,72,0.7],[28,80,0.5],[64,18,0.5],[70,44,0.45]];

    function paintAvatar(g, W, t, cur, col, blink, gaze) {
      const k = W / 100;
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, 100, 100);
      const cr = Math.round(col[0]), cg = Math.round(col[1]), cb = Math.round(col[2]);

      const glow = g.createRadialGradient(50, 50, 34, 50, 50, 52);
      glow.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',0)');
      glow.addColorStop(0.62, 'rgba(' + cr + ',' + cg + ',' + cb + ',0.30)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow;
      g.beginPath(); g.arc(50, 50, 52, 0, Math.PI * 2); g.fill();

      g.save();
      g.beginPath(); g.arc(50, 50, 44.2, 0, Math.PI * 2); g.clip();

      const sky = g.createRadialGradient(42, 32, 4, 50, 50, 54);
      sky.addColorStop(0, '#3d2c7e');
      sky.addColorStop(0.55, '#221a50');
      sky.addColorStop(1, '#0a0720');
      g.fillStyle = sky; g.fillRect(0, 0, 100, 100);

      for (let i = 0; i < STAR_POS.length; i++) {
        const s = STAR_POS[i];
        const a = 0.3 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.7 + i * 1.3));
        g.fillStyle = 'rgba(255,244,208,' + a.toFixed(3) + ')';
        g.beginPath(); g.arc(s[0], s[1], s[2], 0, Math.PI * 2); g.fill();
      }

      const breathe = Math.sin(t * 1.05) * 1.2;
      const bounce = cur.bounce > 0.01 ? -Math.abs(Math.sin(t * 5.4)) * 4 * cur.bounce : 0;
      g.save();
      g.translate(50, 53 + cur.lift + breathe + bounce);
      g.rotate(cur.tilt);
      g.scale(0.94, 0.94);
      drawOwlFace(g, cur, col, blink, gaze);
      g.restore();

      if (cur.thinking > 0.02) {
        for (let i = 0; i < 3; i++) {
          const a = cur.thinking * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 4 - i * 0.9)));
          g.fillStyle = 'rgba(220,205,255,' + a.toFixed(3) + ')';
          g.beginPath(); g.arc(72 + i * 5.4, 30 - i * 3.2, 1.8, 0, Math.PI * 2); g.fill();
        }
      }
      if (cur.zzz > 0.02) {
        g.save();
        g.fillStyle = '#dcd2ff';
        g.textAlign = 'center';
        for (let i = 0; i < 3; i++) {
          const ph = (t * 0.5 + i * 0.33) % 1;
          g.globalAlpha = Math.max(0, cur.zzz * Math.sin(Math.PI * ph) * 0.9);
          g.font = '700 ' + (6 + i * 2.2) + 'px "Segoe UI", sans-serif';
          g.fillText('z', 70 + i * 5.5 + Math.sin(t * 1.5 + i) * 1.2, 40 - ph * 16);
        }
        g.restore();
      }

      g.restore();

      g.save();
      const ringG = g.createLinearGradient(6, 6, 94, 94);
      ringG.addColorStop(0, '#8f6a1c');
      ringG.addColorStop(0.25, '#ffe9a8');
      ringG.addColorStop(0.5, '#c8952b');
      ringG.addColorStop(0.75, '#fff2c0');
      ringG.addColorStop(1, '#8f6a1c');
      g.strokeStyle = ringG; g.lineWidth = 5.4;
      g.beginPath(); g.arc(50, 50, 46, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,245,210,0.65)'; g.lineWidth = 1;
      g.beginPath(); g.arc(50, 50, 42.8, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = 'rgba(255,222,140,0.5)'; g.lineWidth = 1;
      g.beginPath(); g.arc(50, 50, 48.6, 0, Math.PI * 2); g.stroke();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + t * 0.12;
        const bx = 50 + Math.cos(a) * 46, by = 50 + Math.sin(a) * 46;
        g.fillStyle = i % 2 ? 'rgba(255,247,210,0.95)' : 'rgba(255,215,120,0.8)';
        g.beginPath(); g.arc(bx, by, i % 2 ? 1.25 : 0.9, 0, Math.PI * 2); g.fill();
      }
      g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 1.6; g.lineCap = 'round';
      g.beginPath(); g.arc(50, 50, 46, t * 0.6, t * 0.6 + 0.55); g.stroke();
      g.restore();
    }

    // ---------------- full-body Hedwig (perched / flying) ----------------
    function drawLeaf(g, x, y, rot, s, fill) {
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      const k = s || 1;
      g.fillStyle = fill || '#86a85c';
      g.beginPath();
      g.ellipse(0, 0, 4.6 * k, 2.1 * k, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(60,80,30,0.35)'; g.lineWidth = 0.7; g.stroke();
      g.strokeStyle = 'rgba(240,255,220,0.5)'; g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(-3 * k, 0); g.lineTo(3 * k, 0); g.stroke();
      g.restore();
    }

    // A small enchanted twig under Hedwig's talons (drawn in the 120-unit pet space).
    function drawBranch(g, alpha, bob, scale) {
      if (!alpha || alpha <= 0.01) return;
      g.save();
      g.globalAlpha = Math.max(0, Math.min(1, alpha));
      g.translate(60, 108 + (bob || 0));
      g.scale(scale || 1, scale || 1);
      g.translate(-60, -108);

      g.strokeStyle = '#6b4f2e'; g.lineWidth = 3.6; g.lineCap = 'round';
      g.beginPath();
      g.moveTo(2, 114);
      g.quadraticCurveTo(34, 104, 62, 108);
      g.quadraticCurveTo(92, 112, 120, 102);
      g.stroke();
      g.strokeStyle = 'rgba(170,128,76,0.85)'; g.lineWidth = 1.3;
      g.beginPath();
      g.moveTo(6, 110.5);
      g.quadraticCurveTo(36, 101.5, 62, 105.5);
      g.quadraticCurveTo(90, 108.5, 116, 100.5);
      g.stroke();

      g.strokeStyle = '#6b4f2e'; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(30, 106); g.quadraticCurveTo(24, 98, 20, 92); g.stroke();
      g.beginPath(); g.moveTo(92, 108); g.quadraticCurveTo(98, 99, 104, 92); g.stroke();
      g.beginPath(); g.moveTo(62, 106); g.quadraticCurveTo(63, 99, 67, 93); g.stroke();
      g.beginPath(); g.moveTo(44, 106); g.quadraticCurveTo(45, 112, 48, 117); g.stroke();

      drawLeaf(g, 19, 90, -0.75, 1, '#7fa457');
      drawLeaf(g, 13, 96, -1.35, 0.8, '#93b56a');
      drawLeaf(g, 106, 90, -0.55, 1, '#86a85c');
      drawLeaf(g, 112, 96, -0.05, 0.78, '#9dbf72');
      drawLeaf(g, 68, 91, 0.22, 0.95, '#8fb060');
      drawLeaf(g, 61, 94, -0.5, 0.7, '#7fa457');
      drawLeaf(g, 49, 117, 1.15, 0.8, '#8fb060');
      drawLeaf(g, 88, 112, 0.7, 0.72, '#93b56a');
      g.restore();
    }

    // Curled talons that close around the twig when Hedwig grips it.
    function drawToes(g, amount) {
      if (!amount || amount <= 0.02) return;
      const a = Math.min(1, amount);
      for (const fx of [52, 68]) {
        for (const dx of [-4.4, 0, 4.4]) {
          g.strokeStyle = '#d9a33a'; g.lineWidth = 2.2; g.lineCap = 'round';
          g.beginPath();
          g.moveTo(fx + dx * 0.45, 106);
          g.quadraticCurveTo(fx + dx * 0.95, 110 + 1.5 * a, fx + dx * 1.1, 106 + 8.5 * a);
          g.stroke();
          g.strokeStyle = '#6b5127'; g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(fx + dx * 1.1, 106 + 8.5 * a);
          g.lineTo(fx + dx * 1.1 - 0.5, 108.5 + 8.5 * a);
          g.stroke();
        }
      }
    }

    function paintPet(g, W, t, flight, cur, col, blink, gaze) {
      const k = W / 120;
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, 120, 120);

      const bounce = cur.bounce > 0.01 ? -Math.abs(Math.sin(t * 5.4)) * 5 * cur.bounce : 0;
      const breathe = Math.sin(t * 1.6) * 0.8;

      if (flight) {
        const u = flight.u;
        const landing = flight.landing;
        const glide = flight.glide;
        const dir = flight.dir;
        const phase = flight.phase;
        const fl = Math.sin(phase);

        const tailCount = glide > 0.5 ? 1 : 3;
        for (let i = 0; i < tailCount; i++) {
          const a = (0.22 + 0.35 * (0.5 + 0.5 * Math.sin(t * 9 + i * 1.7))) * (1 - glide * 0.6);
          g.fillStyle = 'rgba(255,240,190,' + a.toFixed(3) + ')';
          g.beginPath(); g.arc(102 + i * 4 * dir, 80 + i * 9 + Math.sin(t * 8 + i) * 3, 1.8 - i * 0.3, 0, Math.PI * 2); g.fill();
        }

        // 树枝先长出来（u≥0.68 渐显，u≈0.84 完全出现），金爪随后再探出抓握（u≥0.80 卷趾）。
        const branchA = u > 0.68 ? Math.min(1, (u - 0.68) / 0.16) : 0;
        if (branchA > 0.01) drawBranch(g, branchA, 0, 0.78 + 0.22 * branchA);

        g.save();
        const lean = dir * 0.34 * (1 - landing) + Math.sin(phase) * 0.045 - landing * dir * 0.10;
        g.translate(60, 66);
        g.rotate(lean);
        g.translate(-60, -66);

        for (const side of [-1, 1]) {
          g.save();
          g.translate(60, 62);
          g.scale(side, 1);
          let ang;
          if (landing > 0.01) {
            ang = -0.30 - 0.55 * landing - fl * 0.28 * (1 - landing);
          } else if (glide > 0.01) {
            ang = -0.42 - 0.18 * fl * (1 - glide);
          } else {
            ang = -0.30 - fl * 0.72;
          }
          g.rotate(ang);
          const wg = g.createLinearGradient(0, -30, 20, 6);
          wg.addColorStop(0, '#ffffff'); wg.addColorStop(0.7, '#efeaf9'); wg.addColorStop(1, '#cfc8e6');
          g.fillStyle = wg;
          g.beginPath();
          g.moveTo(2, -4);
          g.quadraticCurveTo(18, -26, 50, -38);
          g.quadraticCurveTo(44, -20, 34, -6);
          g.quadraticCurveTo(22, 8, 4, 8);
          g.closePath(); g.fill();
          g.strokeStyle = 'rgba(90,80,125,0.45)'; g.lineWidth = 1.1; g.stroke();
          g.strokeStyle = 'rgba(120,112,150,0.55)'; g.lineWidth = 1.6; g.lineCap = 'round';
          for (const b of [[20, -20, 27, -14], [27, -26, 34, -20], [35, -31, 42, -26]]) {
            g.beginPath(); g.moveTo(b[0], b[1]); g.lineTo(b[2], b[3]); g.stroke();
          }
          g.restore();
        }

        g.fillStyle = '#e8e3f6';
        g.beginPath(); g.moveTo(72, 84); g.quadraticCurveTo(92, 94, 96, 106); g.quadraticCurveTo(80, 102, 70, 92); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(90,80,125,0.4)'; g.lineWidth = 1; g.stroke();

        const bg = g.createLinearGradient(40, 54, 86, 96);
        bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, '#d4cee9');
        g.fillStyle = bg;
        g.beginPath(); g.ellipse(62, 72, 22, 20, 0.15, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(90,80,125,0.4)'; g.lineWidth = 1; g.stroke();
        g.strokeStyle = 'rgba(130,122,160,0.55)'; g.lineWidth = 1.5; g.lineCap = 'round';
        for (const b of [[52, 76, 56, 80], [60, 80, 64, 84], [50, 84, 54, 88]]) { g.beginPath(); g.moveTo(b[0], b[1]); g.lineTo(b[2], b[3]); g.stroke(); }

        g.save();
        g.translate(55, 50);
        g.scale(0.98, 0.98);
        drawOwlFace(g, cur, col, blink, gaze);
        g.restore();

        if (landing > 0.02) {
          const ext = Math.min(1, landing * 1.6);
          g.strokeStyle = '#d9a33a'; g.lineWidth = 2.6; g.lineCap = 'round';
          for (const fx of [54, 70]) {
            g.beginPath();
            g.moveTo(fx, 86);
            g.quadraticCurveTo(fx, 86 + 7 * ext, fx - 2, 88 + 12 * ext);
            g.stroke();
            for (const dx of [-3.6, 0, 3.6]) {
              g.beginPath();
              g.moveTo(fx - 2, 88 + 12 * ext);
              g.lineTo(fx - 2 + dx * (0.5 + 0.7 * ext), 92 + 12 * ext + 6 * ext);
              g.stroke();
            }
          }
        } else {
          g.strokeStyle = '#d9a33a'; g.lineWidth = 2; g.lineCap = 'round';
          g.beginPath(); g.moveTo(58, 94); g.lineTo(62, 98); g.moveTo(64, 94); g.lineTo(68, 98); g.stroke();
        }
        if (u > 0.80) drawToes(g, Math.min(1, (u - 0.80) / 0.14));

        g.restore();
        return;
      }

      // ---------- perched ----------
      drawBranch(g, cur.branch, cur.bob, 1);
      g.save();
      g.translate(0, cur.lift * 1.4 + breathe + bounce + (cur.bob || 0));
      g.translate(60, 82);
      g.rotate(cur.tilt * 0.7 + 0.02);
      g.translate(-60, -82);

      g.fillStyle = '#e8e3f6';
      g.beginPath();
      g.moveTo(50, 102); g.quadraticCurveTo(44, 114, 48, 118); g.lineTo(56, 110);
      g.lineTo(60, 118); g.lineTo(66, 110); g.lineTo(74, 118); g.quadraticCurveTo(78, 112, 70, 102);
      g.closePath(); g.fill();
      g.strokeStyle = 'rgba(90,80,125,0.4)'; g.lineWidth = 1; g.stroke();

      const bodyG = g.createLinearGradient(34, 50, 86, 112);
      bodyG.addColorStop(0, '#ffffff'); bodyG.addColorStop(0.6, '#f4f1fc'); bodyG.addColorStop(1, '#cbc4e3');
      g.fillStyle = bodyG;
      g.beginPath(); g.ellipse(60, 82, 26, 29, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(90,80,125,0.42)'; g.lineWidth = 1.1; g.stroke();

      g.strokeStyle = 'rgba(130,122,160,0.55)'; g.lineWidth = 1.6; g.lineCap = 'round';
      for (const b of [[52, 82, 56, 86], [60, 88, 64, 92], [53, 94, 57, 98], [65, 80, 69, 84]]) {
        g.beginPath(); g.moveTo(b[0], b[1]); g.lineTo(b[2], b[3]); g.stroke();
      }

      for (const side of [-1, 1]) {
        g.save();
        g.translate(60, 0); g.scale(side, 1); g.translate(-60, 0);
        g.rotate(side * (cur.ruffle || 0) * (0.18 + 0.07 * Math.sin(t * 26)));
        const wg = g.createLinearGradient(30, 60, 40, 110);
        wg.addColorStop(0, '#f6f3fd'); wg.addColorStop(1, '#c5bddf');
        g.fillStyle = wg;
        g.beginPath();
        g.moveTo(38, 62);
        g.quadraticCurveTo(28, 78, 33, 102);
        g.quadraticCurveTo(41, 96, 44, 84);
        g.quadraticCurveTo(46, 72, 44, 62);
        g.closePath(); g.fill();
        g.strokeStyle = 'rgba(90,80,125,0.45)'; g.lineWidth = 1; g.stroke();
        g.strokeStyle = 'rgba(115,108,145,0.55)'; g.lineWidth = 1.6; g.lineCap = 'round';
        g.beginPath(); g.moveTo(34, 74); g.lineTo(41, 78); g.stroke();
        g.beginPath(); g.moveTo(32, 84); g.lineTo(40, 88); g.stroke();
        g.beginPath(); g.moveTo(33, 94); g.lineTo(39, 97); g.stroke();
        g.restore();
      }

      g.fillStyle = '#d9a33a';
      for (const fx of [52, 68]) {
        g.beginPath(); g.moveTo(fx - 3, 108); g.lineTo(fx + 3, 108); g.lineTo(fx + 4, 115); g.lineTo(fx, 112); g.lineTo(fx - 4, 115); g.closePath(); g.fill();
        g.strokeStyle = 'rgba(120,80,20,0.45)'; g.lineWidth = 0.8; g.stroke();
      }
      if ((cur.grip || 0) > 0.02 && (cur.branch || 0) > 0.1) drawToes(g, cur.grip);

      g.save();
      g.translate(60, 54);
      g.scale(1.06, 1.06);
      drawOwlFace(g, cur, col, blink, gaze);
      g.restore();

      g.restore();

      if (cur.thinking > 0.02) {
        for (let i = 0; i < 3; i++) {
          const a = cur.thinking * (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 4 - i * 0.9)));
          g.fillStyle = 'rgba(220,205,255,' + a.toFixed(3) + ')';
          g.beginPath(); g.arc(98 + i * 4, 34 - i * 3, 2, 0, Math.PI * 2); g.fill();
        }
      }
      if (cur.zzz > 0.02) {
        g.save();
        g.fillStyle = '#dcd2ff';
        g.textAlign = 'center';
        for (let i = 0; i < 3; i++) {
          const ph = (t * 0.5 + i * 0.33) % 1;
          g.globalAlpha = Math.max(0, cur.zzz * Math.sin(Math.PI * ph) * 0.9);
          g.font = '700 ' + (8 + i * 3) + 'px "Segoe UI", sans-serif';
          g.fillText('z', 96 + i * 6 + Math.sin(t * 1.5 + i) * 1.6, 48 - ph * 20);
        }
        g.restore();
      }
    }
    // ---------------- session data ----------------
    function readModelSelection(ms) {
      if (!ms) return { provider: null, model: null };
      const lu = ms.lastUsed || ms;
      return {
        provider: (lu && lu.provider) || null,
        model: (lu && (lu.model || lu.id)) || null,
      };
    }

    function readSession(view) {
      if (!view) return { ok: false };
      const row = view.row || {};
      const pv = view.pv || {};
      const tokens = normalizeTokens(pv.tokenUsage || {});
      const total = tokens.uncachedInputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens + tokens.outputTokens;
      const st = pv.sessionStats || {};
      const cp = pv.contextPressure || {};
      const ratio = (cp.contextWindow && cp.projectedTokens) ? (cp.projectedTokens / cp.contextWindow) : 0;
      const mi = readModelSelection(pv.modelSelection);
      return {
        ok: true,
        total,
        tokens,
        turns: st.turns || 0,
        steps: st.steps || 0,
        llmMs: st.llmMs || 0,
        ratio,
        running: !!row.running,
        provider: mi.provider,
        model: mi.model,
      };
    }

    function pickMainSession(sessions) {
      if (!sessions || !sessions.byId) return null;
      const byId = sessions.byId;
      const ids = Object.keys(byId);
      let sid = null;
      for (const id of ids) {
        const r = byId[id];
        if (r && r.retainedBy && (r.retainedBy.mainView || 0) > 0) { sid = id; break; }
      }
      if (!sid) {
        for (const id of ids) { if (byId[id] && byId[id].running) { sid = id; break; } }
      }
      if (!sid) return null;
      const row = byId[sid] || {};
      const snap = sessions.projectionsBySession && sessions.projectionsBySession[sid];
      // 以 projection 快照为主、row.projectionValues 兜底（字段级合并，避免一处缺字段读不到模型/用量）。
      const pv = Object.assign({}, row.projectionValues || {}, (snap && snap.values) || {});
      return { sid, row, pv };
    }

    // 本机累计：逐会话按各自模型计价后求和；不可计价（非 deepseek-official / 模型未知）的会话跳过并计数。
    function aggregateSessions(sessions, atMs) {
      const now = atMs === undefined ? Date.now() : atMs;
      if (!sessions || !sessions.byId) return { sessions: 0, tokens: 0, cost: 0, priced: 0, unpriced: 0, at: now };
      const byId = sessions.byId;
      const pbs = sessions.projectionsBySession || {};
      let tokens = 0;
      let count = 0;
      let cost = 0;
      let priced = 0;
      let unpriced = 0;
      const ids = Object.keys(byId);
      for (const id of ids) {
        count += 1;
        const row = byId[id] || {};
        const pv = row.projectionValues || {};
        const vals = (pbs[id] && pbs[id].values) || {};
        const u = vals.tokenUsage || pv.tokenUsage || null;
        const tk = normalizeTokens(u);
        tokens += tk.uncachedInputTokens + tk.cacheReadTokens + tk.cacheWriteTokens + tk.outputTokens;
        const mi = readModelSelection(vals.modelSelection || pv.modelSelection || null);
        const est = mi.model ? estimateCost(tk, { provider: mi.provider, model: mi.model }, now) : null;
        if (est) { cost += est.cost; priced += 1; } else { unpriced += 1; }
      }
      return { sessions: count, tokens: tokens, cost: cost, priced: priced, unpriced: unpriced, at: now };
    }

    function buildLines(s, moodKey, agg, atMs) {
      const e = EMO[moodKey] || EMO.neutral;
      if (!s || !s.ok) return [e.name + ' · ' + e.hint, '未读到会话数据（加载中或未选中会话）'];
      const lines = [
        e.name + ' · ' + e.hint,
        '本会话 ' + fmtTokens(s.total) + ' tokens · ' + s.turns + ' 轮 · ' + s.steps + ' 步',
        'LLM ' + fmtDur(s.llmMs) + ' · 上下文 ' + Math.round((s.ratio || 0) * 100) + '%' + (s.running ? ' · 运行中' : ''),
      ];
      const est = estimateCost(s.tokens || {}, { provider: s.provider, model: s.model }, atMs === undefined ? Date.now() : atMs);
      if (est) lines.push('花费 ≈ ' + fmtCny(est.cost) + '（估算）');
      else if ((s.total || 0) > 0) lines.push('花费 ≈ 未计价（仅 DeepSeek 官方模型可估算）');
      if (agg && isFinite(Number(agg.cost)) && (agg.priced || 0) > 0) {
        lines.push('本机累计 ≈ ' + fmtCny(agg.cost) + '（估算）' + ((agg.unpriced || 0) > 0 ? ' · ' + agg.unpriced + ' 个会话未计价' : ''));
      }
      return lines;
    }

    // ---------------- shared mood hook ----------------
    function useMood(props) {
      const [mood, setMood] = useState('neutral');
      const latestRef = useRef(null);
      const histRef = useRef({ total: null, turns: null, steps: null, running: null, runningSince: 0, lastChange: Date.now(), burstMood: null, burstUntil: 0, pokedUntil: 0 });
      const moodRef = useRef('neutral');
      const useSessions = props.useSessions;
      const sessions = typeof useSessions === 'function' ? useSessions(function (s) { return s; }) : null;
      const view = sessions ? pickMainSession(sessions) : null;
      const data = readSession(view);
      const agg = aggregateSessions(sessions);
      latestRef.current = { data: data, agg: agg };

      useEffect(function () {
        function tick() {
          const snap = latestRef.current || { data: { ok: false } };
          const s = snap.data;
          const hst = histRef.current;
          const now = Date.now();
          if (!s.ok) {
            if (moodRef.current !== 'neutral') { moodRef.current = 'neutral'; setMood('neutral'); }
            return;
          }
          if (hst.total === null) {
            hst.total = s.total; hst.turns = s.turns; hst.steps = s.steps; hst.running = s.running; hst.lastChange = now;
          }
          const changed = (s.total !== hst.total || s.turns !== hst.turns || s.steps !== hst.steps);
          if (changed) {
            hst.lastChange = now;
            if (!s.running && hst.turns !== null && s.turns > hst.turns) {
              const delta = s.total - (hst.total || 0);
              hst.burstMood = delta >= 60000 ? 'surprised' : 'happy';
              hst.burstUntil = now + 5000;
            }
            hst.total = s.total; hst.turns = s.turns; hst.steps = s.steps;
          }
          if (s.running && !hst.running) hst.runningSince = now;
          if (!s.running && hst.running) hst.lastChange = now;
          hst.running = s.running;

          let next;
          if (now < hst.pokedUntil) next = 'happy';
          else if (now < hst.burstUntil) next = hst.burstMood;
          else if (s.running) {
            if (s.ratio >= 0.85) next = 'confused';
            else if (now - hst.runningSince > 60000) next = 'focus';
            else next = 'think';
          } else if (now - hst.lastChange > 10 * 60 * 1000) next = 'sleepy';
          else if (s.ratio >= 0.85) next = 'sleepy';
          else if (s.total >= 800000) next = 'sleepy';
          else if (s.total >= 400000) next = 'surprised';
          else if (s.total >= 100000) next = 'happy';
          else next = 'neutral';
          if (next !== moodRef.current) { moodRef.current = next; setMood(next); }
        }
        tick();
        const id = setInterval(tick, 700);
        return function () { clearInterval(id); };
      }, []);

      return { mood: mood, moodRef: moodRef, histRef: histRef, latestRef: latestRef };
    }

    // ---------------- canvas animation loop ----------------
    // active=false（宠物隐藏）时停掉 rAF 与 pointermove 监听，避免隐藏后空转。
    function useCanvasLoop(canvasRef, size, drawFn, active) {
      const drawRef = useRef(drawFn);
      drawRef.current = drawFn;
      const activeFlag = active !== false;
      useEffect(function () {
        if (!activeFlag) return undefined;
        let raf = 0;
        let last = performance.now();
        let blinkStart = -10;
        let blinkTimer = 0;
        let blinkNext = 2.5 + Math.random() * 3;
        const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
        function onMove(ev) {
          gaze.tx = ((ev.clientX / window.innerWidth) * 2 - 1) * 0.5;
          gaze.ty = ((ev.clientY / window.innerHeight) * 2 - 1) * 0.35;
        }
        window.addEventListener('pointermove', onMove, { passive: true });
        function frame(now) {
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          const t = now / 1000;
          const canvas = canvasRef.current;
          if (canvas) {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const W = Math.round(size * dpr * 2);
            if (canvas.width !== W) { canvas.width = W; canvas.height = W; }
            blinkTimer += dt;
            if (blinkTimer > blinkNext) { blinkTimer = 0; blinkNext = 2.4 + Math.random() * 3.5; blinkStart = t; }
            const bt = (t - blinkStart) / 0.17;
            const blink = bt >= 0 && bt <= 1 ? Math.sin(Math.PI * bt) : 0;
            gaze.x += (gaze.tx - gaze.x) * 0.08;
            gaze.y += (gaze.ty - gaze.y) * 0.08;
            try { drawRef.current(canvas, W, t, blink, gaze); } catch (e) { /* drawing guard */ }
          }
          raf = requestAnimationFrame(frame);
        }
        raf = requestAnimationFrame(frame);
        return function () { cancelAnimationFrame(raf); window.removeEventListener('pointermove', onMove); };
      }, [size, activeFlag]);
    }

    // ---------------- Avatar (top-left medallion, brand mark slot) ----------------
    function FaceAvatar(props) {
      const canvasRef = useRef(null);
      const [tip, setTip] = useState(null);
      const [hover, setHover] = useState(false);
      const { mood, moodRef, histRef, latestRef } = useMood(props);
      const curRef = useRef(null);
      const colRef = useRef([255, 200, 61]);
      const wrapRef = useRef(null);
      const lastT = useRef(0);
      const aclicksRef = useRef([]);
      const tipTimer = useRef(0);

      useCanvasLoop(canvasRef, AVATAR_SIZE, function (canvas, W, t, blink, gaze) {
        const g = canvas.getContext('2d');
        const moodKey = moodRef.current;
        const tgt = Object.assign({}, BASE, EMO[moodKey].p);
        if (!curRef.current) curRef.current = Object.assign({}, tgt);
        const cur = curRef.current;
        const nowMs = performance.now();
        const dt = lastT.current === 0 ? 0.016 : Math.min(0.05, (nowMs - lastT.current) / 1000);
        lastT.current = nowMs;
        const kk = 1 - Math.exp(-dt * 9);
        for (const key in BASE) cur[key] = cur[key] + ((tgt[key] !== undefined ? tgt[key] : BASE[key]) - cur[key]) * kk;
        const cTgt = hexRgb(EMO[moodKey].color);
        for (let i = 0; i < 3; i++) colRef.current[i] += (cTgt[i] - colRef.current[i]) * kk;
        paintAvatar(g, W, t, cur, colRef.current, blink, gaze);
      });

      useEffect(function () {
        if (hover) {
          const el = canvasRef.current;
          if (el) {
            const r = el.getBoundingClientRect();
            const snap = latestRef.current || {};
            setTip({ x: Math.round(r.right + 10), y: Math.round(r.top + r.height / 2), lines: buildLines(snap.data, moodRef.current, snap.agg, Date.now()) });
          }
        } else if (tip && Date.now() >= histRef.current.pokedUntil) {
          setTip(null);
        }
      }, [hover]);

      // 卸载时清掉头像气泡定时器（HMR 重载也不残留）。
      useEffect(function () {
        return function () { clearTimeout(tipTimer.current); };
      }, []);

      useEffect(function () {
        try {
          const el = wrapRef.current;
          if (!el) return;
          let n = el.parentElement;
          for (let i = 0; i < 4 && n; i++) {
            if (n.tagName === 'BUTTON') { n.style.overflow = 'visible'; break; }
            n = n.parentElement;
          }
        } catch (e) { /* ignore */ }
      }, []);

      function handleAvatarClick() {
        const now = performance.now();
        const arr = aclicksRef.current.filter(function (t) { return now - t < 1500; });
        arr.push(now);
        aclicksRef.current = arr;
        if (arr.length >= 3) {
          aclicksRef.current = [];
          clearTimeout(tipTimer.current);
          setTip(null);
          petBus.emit('summon');
          return;
        }
        histRef.current.pokedUntil = Date.now() + 2600;
        moodRef.current = 'happy';
        const el = canvasRef.current;
        if (el) {
          const r = el.getBoundingClientRect();
          const snap = latestRef.current || {};
          setTip({ x: Math.round(r.right + 10), y: Math.round(r.top + r.height / 2), lines: buildLines(snap.data, 'happy', snap.agg, Date.now()) });
          clearTimeout(tipTimer.current);
          tipTimer.current = setTimeout(function () { setTip(null); }, 4000);
        }
      }

      function onAvatarKeyDown(ev) {
        if (!ev) return;
        const k = ev.key;
        if (k !== 'Enter' && k !== ' ' && k !== 'Spacebar' && k !== 'Space') return;
        ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        handleAvatarClick();
      }

      // Capture-phase click handling: the avatar sits inside the sidebar brand
      // button (a New Session shortcut), so the avatar's own presses must be
      // claimed before React's root-level bubble listener reaches that button.
      useEffect(function () {
        function onDocClick(ev) {
          const el = wrapRef.current;
          if (!el) return;
          const r = el.getBoundingClientRect();
          if (r.width === 0) return;
          const inside = (ev.target && el.contains(ev.target)) || (ev.clientX >= r.left - 2 && ev.clientX <= r.right + 2 && ev.clientY >= r.top - 2 && ev.clientY <= r.bottom + 2);
          if (!inside) return;
          ev.preventDefault();
          ev.stopPropagation();
          handleAvatarClick();
        }
        document.addEventListener('click', onDocClick, true);
        return function () { document.removeEventListener('click', onDocClick, true); };
      }, []);

      const bubble = tip ? h('div', {
        'data-face-pet-bubble': '1',
        style: {
          position: 'fixed', left: tip.x + 'px', top: tip.y + 'px', transform: 'translateY(-50%)',
          zIndex: 99999, pointerEvents: 'none', maxWidth: '360px',
          background: 'rgba(16,12,38,0.94)', border: '1px solid rgba(246,212,124,0.55)',
          borderRadius: '12px', padding: '9px 13px', color: '#f4efff',
          font: '12px/1.65 "Microsoft YaHei", "Segoe UI", sans-serif',
          boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
          whiteSpace: 'nowrap',
        },
      }, tip.lines.map(function (line, i) {
        return h('div', { key: i, style: { fontWeight: i === 0 ? 600 : 400, opacity: i === 0 ? 1 : 0.82 } }, line);
      })) : null;

      return h(React.Fragment, null,
        h('span', {
          ref: wrapRef,
          'data-face-pet': '1',
          role: 'button',
          tabIndex: 0,
          'aria-label': '海德薇头像：点一下逗逗它；连点三下（或按回车/空格）把它叫回右下角，隐藏时则把它召唤出来',
          title: '海德薇：点一下逗逗它 · 连点三下左上角头像：把它叫回右下角（隐藏时则把它召唤出来）',
          onMouseEnter: function () { setHover(true); },
          onMouseLeave: function () { setHover(false); },
          onKeyDown: onAvatarKeyDown,
          style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: AVATAR_SIZE + 'px', height: AVATAR_SIZE + 'px', cursor: 'pointer', position: 'relative', zIndex: 2, margin: '-3px 0' },
        }, h('canvas', {
          ref: canvasRef,
          width: AVATAR_SIZE * 2, height: AVATAR_SIZE * 2,
          style: { width: AVATAR_SIZE + 'px', height: AVATAR_SIZE + 'px', display: 'block', filter: 'drop-shadow(0 0 2px rgba(255,215,120,0.45))' },
        })),
        bubble ? (createPortal ? createPortal(bubble, document.body) : bubble) : null
      );
    }
    // ---------------- shared bus + wingbeat audio ----------------
    const petBus = { subs: new Set(), emit: function (msg) { this.subs.forEach(function (fn) { try { fn(msg); } catch (e) { /* ignore */ } }); } };
    const FLIGHT_MS = 3400;
    const FLIGHT_BEATS = 8;

    // 合成拍翅音效；返回一个「提前停止并关闭 AudioContext」的 disposer（飞行取消 / 卸载时调用）。
    function playWingbeats(durationMs, beats) {
      let ac = null;
      let closeTimer = 0;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ac = new AC();
        if (ac.state === 'suspended') { try { ac.resume(); } catch (e) { /* ignore */ } }
        const sr = ac.sampleRate;
        const buf = ac.createBuffer(1, Math.floor(sr * 0.30), sr);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1);
        const dur = durationMs / 1000;
        const t0 = ac.currentTime + 0.03;
        for (let b = 0; b < beats; b++) {
          const un = (b + 0.5) / beats;
          if (un > 0.42 && un < 0.56) continue;
          const at = t0 + un * dur;
          const src = ac.createBufferSource(); src.buffer = buf;
          const filt = ac.createBiquadFilter();
          filt.type = 'bandpass';
          filt.frequency.value = 320 + (b % 2) * 160;
          filt.Q.value = 0.7;
          const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
          const gain = ac.createGain();
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(0.16, at + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
          src.connect(filt); filt.connect(lp); lp.connect(gain); gain.connect(ac.destination);
          src.start(at); src.stop(at + 0.3);
        }
        const landAt = t0 + dur - 0.06;
        const thud = ac.createOscillator(); thud.type = 'sine'; thud.frequency.setValueAtTime(95, landAt);
        thud.frequency.exponentialRampToValueAtTime(55, landAt + 0.12);
        const tg = ac.createGain();
        tg.gain.setValueAtTime(0.0001, landAt);
        tg.gain.exponentialRampToValueAtTime(0.10, landAt + 0.015);
        tg.gain.exponentialRampToValueAtTime(0.0001, landAt + 0.16);
        thud.connect(tg); tg.connect(ac.destination); thud.start(landAt); thud.stop(landAt + 0.2);
        const ctxRef = ac;
        closeTimer = setTimeout(function () {
          closeTimer = 0;
          try { ctxRef.close(); } catch (e) { /* ignore */ }
        }, durationMs + 900);
        return function stopWingAudio() {
          if (closeTimer) { clearTimeout(closeTimer); closeTimer = 0; }
          try { ctxRef.close(); } catch (e) { /* ignore */ }
        };
      } catch (e) {
        if (ac) { try { ac.close(); } catch (e2) { /* ignore */ } }
        return null;
      }
    }

    // ---------------- click state machine (single / double / triple) ----------------
    // 规则：相邻两击间隔 ≤450ms 属于同一连击序列；第 3 击立即「回家」；2 击后 450ms 内
    // 没有第 3 击 → 双击；1 击后 450ms 内没有第 2 击 → 单击。触发双击/三连点后
    // 650ms 内的后续点击视为离场瞬间，不再排队（真正飞行期间由组件的 canClick 忽略）。
    // 状态机不碰 DOM/React：时间、定时器、回调均可注入，便于假时钟单测。
    function createClickMachine(hooks) {
      hooks = hooks || {};
      const gap = hooks.gapMs === undefined ? CLICK_GAP_MS : hooks.gapMs;
      const lockMs = hooks.lockMs === undefined ? CLICK_ACTION_LOCK_MS : hooks.lockMs;
      const now = hooks.now || function () {
        return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      };
      const setTimer = hooks.setTimer || function (fn, ms) { return setTimeout(fn, ms); };
      const clearTimer = hooks.clearTimer || function (id) { clearTimeout(id); };
      const canClick = hooks.canClick || null;
      let count = 0;
      let last = 0;
      let timer = 0;
      let lockedUntil = 0;

      function emit(kind, at) {
        if (kind === 'double' || kind === 'triple') lockedUntil = at + lockMs;
        const fn = kind === 'single' ? hooks.onSingle : (kind === 'double' ? hooks.onDouble : hooks.onTriple);
        if (typeof fn === 'function') { try { fn(at); } catch (e) { /* 回调异常不能卡死状态机 */ } }
      }

      function click(at) {
        const t = at === undefined ? now() : at;
        if (t < lockedUntil) return false;
        if (canClick && !canClick(t)) return false;
        if (timer) { clearTimer(timer); timer = 0; }
        if (count > 0 && (t - last) <= gap) count += 1;
        else count = 1;
        const first = count === 1;
        last = t;
        if (count >= 3) {
          count = 0;
          emit('triple', t);
          return true;
        }
        if (first && typeof hooks.onFirst === 'function') {
          try { hooks.onFirst(t); } catch (e) { /* 首击回调异常忽略 */ }
        }
        const settle = function () {
          timer = 0;
          if (count === 0) return;
          const due = now();
          const remain = gap - (due - last);
          // 极少数时钟粒度导致定时器略早触发：顺延剩余窗口，保证「等满 450ms 才确认」。
          if (remain > 0.5) { timer = setTimer(settle, remain); return; }
          const done = count;
          count = 0;
          if (done >= 3) emit('triple', due);
          else if (done === 2) emit('double', due);
          else emit('single', due);
        };
        timer = setTimer(settle, gap);
        return true;
      }

      function reset() {
        if (timer) { clearTimer(timer); timer = 0; }
        count = 0;
        last = 0;
      }

      function isPending() { return !!timer && count > 0; }

      function getState() { return { count: count, last: last, pending: !!timer && count > 0, lockedUntil: lockedUntil }; }

      return { click: click, reset: reset, isPending: isPending, getState: getState };
    }

    // ---------------- Floating Hedwig entity (shell.overlay) ----------------
    function measureDown() {
      const w = window.innerWidth || 1200;
      const hh = window.innerHeight || 800;
      return { x: Math.max(8, w - PET_W - 18), y: Math.max(8, hh - PET_H - 46) };
    }

    function measureHome() {
      try {
        const els = document.querySelectorAll('[data-face-pet]');
        for (let i = 0; i < els.length; i++) {
          const r = els[i].getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            return { x: Math.max(4, r.left - 16), y: Math.max(4, r.top - 42) };
          }
        }
      } catch (e) { /* ignore */ }
      return { x: 16, y: 50 };
    }

    // 多币种钱包：按币种分组求和（不再把 USD 加到 CNY 上再错标成最后一种币种）。
    function walletText(wallets, bonus) {
      function group(list) {
        const order = [];
        const sums = {};
        for (const w of list || []) {
          const v = parseFloat(w && w.balance);
          if (!isFinite(v)) continue;
          const c = String((w && w.currency) || 'CNY').toUpperCase();
          if (!Object.prototype.hasOwnProperty.call(sums, c)) { sums[c] = 0; order.push(c); }
          sums[c] += v;
        }
        return order.map(function (c) { return { currency: c, total: sums[c] }; });
      }
      function sym(c) { return c === 'USD' ? '$' : (c === 'CNY' ? '¥' : c + ' '); }
      function fmt(items) {
        return items.map(function (it) { return sym(it.currency) + it.total.toFixed(2); }).join(' + ');
      }
      const positive = function (it) { return it.total > 0.0000001; };
      const a = group(wallets).filter(positive);
      const b = group(bonus).filter(positive);
      const parts = [];
      if (a.length) parts.push('充值 ' + fmt(a));
      if (b.length) parts.push('赠金 ' + fmt(b));
      return parts.length ? parts.join(' · ') : '暂无余额';
    }

    function clampNum(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

    // 信息卡定位（纯函数）：优先放在宠物上方（用 bottom 锚定，卡片再高也向上生长、不会出屏），
    // 上方空间不足则放到下方并用 maxHeight 限制；水平方向居中于宠物并夹在视口内，窄窗口自动收窄。
    function cardLayout(pos, W, H, estH) {
      const vw = W || 1200;
      const vh = H || 800;
      const cw = Math.min(CARD_W, Math.max(80, vw - 24));
      const maxLeft = Math.max(0, vw - cw);
      const margin = Math.min(12, maxLeft);
      const desired = pos.x + PET_W / 2 - cw / 2;
      const left = Math.max(0, Math.min(maxLeft, Math.max(margin, Math.min(desired, maxLeft - margin))));
      const spaceAbove = Math.max(0, pos.y - 10);
      const spaceBelow = Math.max(0, vh - (pos.y + PET_H) - 10);
      const need = estH || CARD_EST_H;
      const above = spaceAbove >= need || spaceAbove >= spaceBelow;
      if (above) {
        return {
          left: left, width: cw, above: true,
          bottom: Math.max(8, vh - pos.y + 10), top: null,
          maxHeight: Math.max(80, Math.min(spaceAbove, vh - 16)),
        };
      }
      return {
        left: left, width: cw, above: false,
        bottom: null, top: Math.max(8, Math.min(pos.y + PET_H + 10, vh - 80)),
        maxHeight: Math.max(80, Math.min(spaceBelow, vh - 16)),
      };
    }

    function flightPoint(from, to, u) {
      const e = u * u * (3 - 2 * u);
      const dx = to.x - from.x, dy = to.y - from.y;
      const len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len, ny = dx / len;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const bulge = Math.min(170, Math.max(90, len * 0.17));
      const cxl = (from.x + to.x) / 2 + nx * bulge;
      const cyl = (from.y + to.y) / 2 + ny * bulge;
      let bx = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * cxl + e * e * to.x;
      let by = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * cyl + e * e * to.y;
      const env = Math.sin(Math.PI * u);
      const wave = Math.sin(u * Math.PI * 2 * 2.2) * 15 * env;
      bx += nx * wave;
      by += ny * wave;
      return { x: bx, y: by };
    }

    const PET_BLOCK_SELECTOR = '[data-face-pet],[data-face-pet-entity],[data-face-pet-card],[data-face-pet-bubble],[data-face-pet-prey],[data-face-pet-catch]';

    function isPetUiNode(el) {
      try { return !!(el && el.closest && el.closest(PET_BLOCK_SELECTOR)); } catch (e) { return false; }
    }

    // Scans the live DSH layout and returns padded rectangles for everything
    // that carries visible content: text runs, controls and media.
    function collectObstacleRects() {
      const rects = [];
      const W = window.innerWidth || 1200;
      const H = window.innerHeight || 800;
      try {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) {
          if (!n.nodeValue || !n.nodeValue.trim()) continue;
          const p = n.parentElement;
          if (!p) continue;
          const tag = p.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TITLE') continue;
          if (isPetUiNode(p)) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const list = range.getClientRects();
          for (let i = 0; i < list.length; i++) {
            const r = list[i];
            if (r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W) {
              rects.push({ l: r.left - 4, t: r.top - 3, r: r.right + 4, b: r.bottom + 3 });
            }
          }
        }
        const nodes = document.querySelectorAll('img,svg,canvas,video,button,input,textarea,select,[role="button"],[contenteditable="true"]');
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i];
          if (isPetUiNode(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W) {
            rects.push({ l: r.left - 4, t: r.top - 3, r: r.right + 4, b: r.bottom + 3 });
          }
        }
      } catch (e) { /* ignore */ }
      return rects;
    }

    // 障碍扫描缓存：800ms TTL + 窗口尺寸失效；避免每个 tick / 每次选点都同步长扫。
    const scanCache = { at: 0, w: 0, h: 0, rects: null };
    function invalidateObstacleCache() {
      scanCache.at = 0;
      scanCache.rects = null;
    }
    function getObstacleRects(force) {
      const W = window.innerWidth || 1200;
      const H = window.innerHeight || 800;
      const now = Date.now();
      if (!force && scanCache.rects && scanCache.w === W && scanCache.h === H && now >= scanCache.at && (now - scanCache.at) < SCAN_TTL_MS) {
        return scanCache.rects;
      }
      const rects = collectObstacleRects();
      scanCache.at = now;
      scanCache.w = W;
      scanCache.h = H;
      scanCache.rects = rects;
      return rects;
    }
    // 把耗时扫描放进浏览器空闲时段（不支持 requestIdleCallback 时退回 setTimeout 0）；返回取消函数。
    function whenIdle(fn) {
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(fn, { timeout: 400 });
        return function () {
          try { if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(id); } catch (e) { /* ignore */ }
        };
      }
      const id = setTimeout(function () { fn({ didTimeout: true }); }, 0);
      return function () { clearTimeout(id); };
    }

    // Grid-search the window for spots where a whole Hedwig (92x100) fits
    // without touching any content rectangle; score by clearance to content/edges.
    // 可传合成 rects / viewport 做纯算法单测与基准；不传则用缓存的实时扫描。
    function computeBlankSpots(obs, W, H) {
      const rects = Array.isArray(obs) ? obs : getObstacleRects();
      const vw = W || window.innerWidth || 1200;
      const vh = H || window.innerHeight || 800;
      const stepX = 24, stepY = 22, pad = 6;
      const nx = Math.max(0, Math.floor((vw - PET_W - 2 * pad) / stepX) + 1);
      const ny = Math.max(0, Math.floor((vh - PET_H - 2 * pad) / stepY) + 1);
      if (!nx || !ny) return [];
      // 1) 二维差分标记「被障碍覆盖的候选格」：O(障碍数 + 候选格数)，不再为每个候选遍历全部障碍。
      const stride = ny + 1;
      const diff = new Int32Array((nx + 1) * (ny + 1));
      for (let k = 0; k < rects.length; k++) {
        const o = rects[k];
        let i0 = Math.floor((o.l - PET_W - pad) / stepX) + 1;
        let i1 = Math.ceil((o.r - pad) / stepX) - 1;
        let j0 = Math.floor((o.t - PET_H - pad) / stepY) + 1;
        let j1 = Math.ceil((o.b - pad) / stepY) - 1;
        if (i0 < 0) i0 = 0;
        if (j0 < 0) j0 = 0;
        if (i1 >= nx) i1 = nx - 1;
        if (j1 >= ny) j1 = ny - 1;
        if (i0 > i1 || j0 > j1) continue;
        diff[i0 * stride + j0] += 1;
        diff[(i1 + 1) * stride + j0] -= 1;
        diff[i0 * stride + (j1 + 1)] -= 1;
        diff[(i1 + 1) * stride + (j1 + 1)] += 1;
      }
      const spots = [];
      for (let i = 0; i < nx; i++) {
        const x = pad + i * stepX;
        for (let j = 0; j < ny; j++) {
          // 2) 原地二维前缀和：>0 即该候选与至少一个障碍相交。
          let cov = diff[i * stride + j];
          if (i > 0) cov += diff[(i - 1) * stride + j];
          if (j > 0) cov += diff[i * stride + (j - 1)];
          if (i > 0 && j > 0) cov -= diff[(i - 1) * stride + (j - 1)];
          diff[i * stride + j] = cov;
          if (cov > 0) continue;
          const y = pad + j * stepY;
          const l = x, t = y, r = x + PET_W, b = y + PET_H;
          // 3) 仅对空白候选求 clearance；用当前 minD 做包围盒剪枝，绝大多数障碍 4 次比较即跳过。
          let minD = 400;
          for (let k = 0; k < rects.length; k++) {
            const o = rects[k];
            if (o.r <= l - minD || o.l >= r + minD || o.b <= t - minD || o.t >= b + minD) continue;
            const dx = o.l > r ? o.l - r : (l > o.r ? l - o.r : 0);
            const dy = o.t > b ? o.t - b : (t > o.b ? t - o.b : 0);
            if (dx === 0 && dy === 0) { minD = 0; break; }
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d < minD) minD = d;
          }
          const edge = Math.min(l, vw - r, t, vh - b);
          spots.push({ x: x, y: y, clearance: Math.round(minD), score: Math.min(200, minD) + Math.min(40, edge) * 0.5 });
        }
      }
      spots.sort(function (a, b) { return b.score - a.score; });
      return spots;
    }

    function pickBlankSpot(opts) {
      opts = opts || {};
      let spots;
      try {
        spots = Array.isArray(opts.spots) ? opts.spots.slice() : computeBlankSpots(opts.rects, opts.width, opts.height);
      } catch (e) { spots = []; }
      if (!spots.length) return null;
      const kept = [];
      for (let i = 0; i < spots.length && kept.length < 16; i++) {
        const s = spots[i];
        let far = true;
        for (let j = 0; j < kept.length; j++) {
          if (Math.hypot(kept[j].x - s.x, kept[j].y - s.y) < 110) { far = false; break; }
        }
        if (far) kept.push(s);
      }
      const avoid = opts.avoid;
      const minDist = opts.minDist || 0;
      let pool = kept;
      if (avoid && minDist > 0) {
        const farEnough = function (s) { return Math.hypot(s.x - avoid.x, s.y - avoid.y) >= minDist; };
        pool = kept.filter(farEnough);
        if (!pool.length) pool = spots.filter(farEnough);
        // A4：过滤后没有候选就返回 null，绝不回退到近点或原点。
        if (!pool.length) return null;
      }
      if (!pool.length) return null;
      let total = 0;
      const weights = [];
      for (let i = 0; i < pool.length; i++) {
        const w = Math.max(1, Math.min(240, pool[i].clearance || 0));
        weights.push(w); total += w;
      }
      const rnd = typeof opts.random === 'function' ? opts.random : Math.random;
      let roll = rnd() * total;
      for (let i = 0; i < pool.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return pool[i];
      }
      return pool[0];
    }

    function spotBlocked(p, obs) {
      try {
        const rects = Array.isArray(obs) ? obs : getObstacleRects();
        const l = p.x, t = p.y, r = p.x + PET_W, b = p.y + PET_H;
        let area = 0;
        for (let i = 0; i < rects.length; i++) {
          const o = rects[i];
          const w = Math.min(r, o.r) - Math.max(l, o.l);
          const h = Math.min(b, o.b) - Math.max(t, o.t);
          if (w > 0 && h > 0) area += w * h;
        }
        return area > 900;
      } catch (e) { return false; }
    }

    function FacePetEntity(props) {
      const canvasRef = useRef(null);
      const [flying, setFlying] = useState(false);
      const [pos, setPos] = useState(function () { return measureDown(); });
      const posRef = useRef(pos);
      const flyingRef = useRef(false);
      const [visible, setVisible] = useState(true);
      const visibleRef = useRef(true);
      const flightInfoRef = useRef(null);
      const actionParamsRef = useRef(null);
      const actionRef = useRef(null);
      const nextWhimRef = useRef(0);
      const disposedRef = useRef(false);
      const flightSeqRef = useRef(0);
      const wingStopRef = useRef(null);
      const summonTimerRef = useRef(0);
      const clickRef = useRef(null);
      const [prey, setPrey] = useState(null);
      const [catchFx, setCatchFx] = useState(null);
      const [card, setCard] = useState(false);
      const cardRef = useRef(false);
      const cardTimer = useRef(0);
      const [bubble, setBubble] = useState(null);
      const bubbleTimer = useRef(0);
      const bobRef = useRef({ t0: 0 });
      const curRef = useRef(null);
      const colRef = useRef([255, 200, 61]);
      const lastT = useRef(0);
      const { mood, moodRef, histRef, latestRef } = useMood(props);
      const [balance, setBalance] = useState(null);
      const balanceRef = useRef(null);
      const balanceSeqRef = useRef(0);
      const loadBalance = props.loadBalance;

      // 隐藏（回家）后停掉 rAF 空转；重新召唤时再恢复。
      useCanvasLoop(canvasRef, PET_W, function (canvas, W, t, blink, gaze) {
        const g = canvas.getContext('2d');
        const moodKey = moodRef.current;
        const moodTgt = Object.assign({}, BASE, EMO[moodKey].p);
        const act = actionParamsRef.current;
        const tgt = act ? Object.assign({}, moodTgt, act) : moodTgt;
        if (!curRef.current) curRef.current = Object.assign({}, tgt);
        const cur = curRef.current;
        const nowMs = performance.now();
        const dt = lastT.current === 0 ? 0.016 : Math.min(0.05, (nowMs - lastT.current) / 1000);
        lastT.current = nowMs;
        const kk = 1 - Math.exp(-dt * 9);
        for (const key in BASE) cur[key] = cur[key] + (((tgt[key] !== undefined ? tgt[key] : BASE[key]) || 0) - cur[key]) * kk;
        const cTgt = hexRgb(EMO[moodKey].color);
        for (let i = 0; i < 3; i++) colRef.current[i] += (cTgt[i] - colRef.current[i]) * kk;
        const bb = bobRef.current;
        if (bb && bb.t0) {
          const be = (nowMs - bb.t0) / 1000;
          cur.bob = (be >= 0 && be < 1.4) ? Math.sin(be * 17) * Math.exp(-be * 4.6) * 4.4 : 0;
        } else {
          cur.bob = 0;
        }
        const flight = flightInfoRef.current;
        paintPet(g, W, t, flight, cur, colRef.current, blink, gaze);
      }, visible);

      // ---- balance: 统一走带序号/卸载守卫的 fetchBalance ----
      function fetchBalance() {
        if (typeof loadBalance !== 'function') return Promise.resolve(null);
        const seq = ++balanceSeqRef.current;
        let p;
        try { p = Promise.resolve(loadBalance()); } catch (e) { p = Promise.resolve(null); }
        return p.then(function (res) {
          if (disposedRef.current || seq !== balanceSeqRef.current || !res) return null;
          res.at = Date.now();
          balanceRef.current = res;
          setBalance(res);
          return res;
        }).catch(function () { return null; });
      }

      useEffect(function () {
        let alive = true;
        function refresh() {
          if (!alive) return;
          fetchBalance().then(function (res) {
            if (!alive || disposedRef.current || res) return;
            // 失败/异常时安全降级（仅当还没有任何余额状态时）。
            if (!balanceRef.current) {
              const err = { status: 'error', at: Date.now() };
              balanceRef.current = err;
              setBalance(err);
            }
          });
        }
        refresh();
        const id = setInterval(refresh, 60000);
        return function () { alive = false; clearInterval(id); };
      }, []);

      useEffect(function () {
        disposedRef.current = false;
        const t1 = setTimeout(function () { showCard(10000); }, 700);
        let resizeTimer = 0;
        function onResize() {
          invalidateObstacleCache();
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(function () {
            resizeTimer = 0;
            if (disposedRef.current || flyingRef.current || !visibleRef.current || actionRef.current) return;
            const p = posRef.current;
            const W = window.innerWidth, H = window.innerHeight;
            if (p.x + PET_W > W - 4 || p.y + PET_H > H - 4 || spotBlocked(p)) relocateBlocked();
          }, 380);
        }
        window.addEventListener('resize', onResize);
        function onBus(msg) { if (msg === 'summon') summon(); }
        petBus.subs.add(onBus);
        nextWhimRef.current = Date.now() + 6500;
        return function () {
          disposedRef.current = true;
          clearTimeout(t1);
          clearTimeout(cardTimer.current); cardTimer.current = 0;
          clearTimeout(bubbleTimer.current); bubbleTimer.current = 0;
          clearTimeout(resizeTimer);
          clearTimeout(summonTimerRef.current); summonTimerRef.current = 0;
          if (clickRef.current) clickRef.current.reset();
          cancelAction();
          stopWing();
          window.removeEventListener('resize', onResize);
          petBus.subs.delete(onBus);
        };
      }, []);

      // ---- autonomous behaviour scheduler ----
      useEffect(function () {
        const id = setInterval(function () {
          if (disposedRef.current) return;
          if (!visibleRef.current || flyingRef.current || actionRef.current) return;
          if (clickRef.current && clickRef.current.isPending()) return; // 点击确认等待期间不启动自主行为
          if (cardRef.current) return;
          if (Date.now() < nextWhimRef.current) return;
          startWhim();
        }, 1200);
        return function () { clearInterval(id); };
      }, []);

      // ---- 被内容占位巡检：把耗时 DOM 扫描放进空闲回调，不阻塞 6s 定时器 ----
      useEffect(function () {
        let cancelIdle = null;
        const id = setInterval(function () {
          if (disposedRef.current || !visibleRef.current || flyingRef.current || actionRef.current) return;
          if (clickRef.current && clickRef.current.isPending()) return;
          if (cancelIdle) { cancelIdle(); cancelIdle = null; }
          cancelIdle = whenIdle(function () {
            cancelIdle = null;
            if (disposedRef.current || !visibleRef.current || flyingRef.current || actionRef.current) return;
            const rects = getObstacleRects(true);
            if (spotBlocked(posRef.current, rects)) relocateBlocked();
          });
        }, 6000);
        return function () { clearInterval(id); if (cancelIdle) cancelIdle(); cancelIdle = null; };
      }, []);

      // ---- click state machine（单击 / 双击 / 三连点）----
      if (!clickRef.current) {
        clickRef.current = createClickMachine({
          now: function () { return performance.now(); },
          canClick: function () { return !flyingRef.current && visibleRef.current && !disposedRef.current; },
          onFirst: function () {
            // 首击：正在自主行为（非飞行）→ 立即停住并把下一次自主行为推后。
            if (actionRef.current) cancelAction();
            nextWhimRef.current = Math.max(nextWhimRef.current, Date.now() + 2600);
          },
          onSingle: function () {
            if (flyingRef.current || !visibleRef.current || disposedRef.current) return;
            histRef.current.pokedUntil = Date.now() + 1400;
            moodRef.current = 'happy';
            showCard(7000);
          },
          onDouble: function () {
            shoo();
          },
          onTriple: function () {
            if (flyingRef.current || !visibleRef.current) return;
            cancelAction();
            void flyTo('home');
          },
        });
      }

      function showCard(ms) {
        if (disposedRef.current) return;
        cardRef.current = true;
        setCard(true);
        clearTimeout(cardTimer.current);
        cardTimer.current = setTimeout(function () {
          cardTimer.current = 0;
          if (disposedRef.current) return;
          cardRef.current = false;
          setCard(false);
        }, ms);
        const cur = balanceRef.current;
        const stale = !cur || cur.at === undefined || (Date.now() - (cur.at || 0) > 30000);
        if (stale) void fetchBalance();
      }

      function hideCard() {
        cardRef.current = false;
        setCard(false);
        clearTimeout(cardTimer.current);
        cardTimer.current = 0;
      }

      function flashBubble(text) {
        setBubble(text);
        clearTimeout(bubbleTimer.current);
        bubbleTimer.current = setTimeout(function () {
          bubbleTimer.current = 0;
          if (!disposedRef.current) setBubble(null);
        }, 1600);
      }

      // ---- action plumbing ----
      function beginAction(kind) {
        const a = { kind: kind, cancelled: false, timers: [] };
        actionRef.current = a;
        return a;
      }

      function endAction(a) {
        // B8：只有仍是「当前动作」时才清理，旧异步链不能清掉新动作的参数/引用。
        if (actionRef.current !== a) return;
        actionRef.current = null;
        actionParamsRef.current = null;
      }

      function stopWing() {
        const w = wingStopRef.current;
        wingStopRef.current = null;
        if (typeof w === 'function') { try { w(); } catch (e) { /* ignore */ } }
      }

      function cancelAction() {
        const a = actionRef.current;
        if (a) {
          a.cancelled = true;
          actionRef.current = null;
          try { a.timers.forEach(function (f) { f(); }); } catch (e) { /* ignore */ }
        }
        // 任何进行中的飞行/动作参数立即失效：旧 rAF 帧凭 flightSeqRef 自我终止，不再 setPos。
        flightSeqRef.current += 1;
        stopWing();
        actionParamsRef.current = null;
        flightInfoRef.current = null;
        if (!disposedRef.current) { setPrey(null); setCatchFx(null); }
      }

      // 动作内的帧循环：注册 finish 到 a.timers，cancelAction 能立刻 resolve 并取消 rAF。
      function animFrame(a, ms, fn) {
        return new Promise(function (resolve) {
          let done = false;
          let raf = 0;
          function finish() {
            if (done) return;
            done = true;
            if (raf) cancelAnimationFrame(raf);
            resolve();
          }
          a.timers.push(finish);
          const t0 = performance.now();
          function step(now) {
            if (disposedRef.current || a.cancelled || actionRef.current !== a) { finish(); return; }
            const u = Math.min(1, (now - t0) / ms);
            fn(u, now / 1000);
            if (u < 1) raf = requestAnimationFrame(step);
            else finish();
          }
          raf = requestAnimationFrame(step);
        });
      }

      function animParams(a, ms, fn) {
        return animFrame(a, ms, function (u, t) {
          if (a.cancelled || actionRef.current !== a) return;
          actionParamsRef.current = fn(u, t);
        });
      }

      function animateFlight(from, to, dur, dir, opts, a) {
        opts = opts || {};
        return new Promise(function (resolve) {
          if (a && a.cancelled) { resolve(false); return; }
          if (disposedRef.current) { resolve(false); return; }
          const seq = ++flightSeqRef.current; // 每次飞行一个新令牌，旧 rAF 帧全部失效
          const start = performance.now();
          const beats = opts.beats || FLIGHT_BEATS;
          if (opts.sound !== false) {
            stopWing();
            wingStopRef.current = playWingbeats(dur, beats);
          }
          function alive() {
            return !disposedRef.current && seq === flightSeqRef.current && !(a && a.cancelled);
          }
          function step(now) {
            if (!alive()) {
              if (seq === flightSeqRef.current) flightInfoRef.current = null;
              resolve(false);
              return;
            }
            const u = Math.min(1, (now - start) / dur);
            const pt = flightPoint(from, to, u);
            posRef.current = pt; setPos(pt);
            const glide = (u > 0.42 && u < 0.56) ? Math.sin(((u - 0.42) / 0.14) * Math.PI) : 0;
            const landing = u > 0.78 ? Math.min(1, (u - 0.78) / 0.22) : 0;
            flightInfoRef.current = { u: u, phase: u * Math.PI * 2 * beats, glide: glide, landing: landing, dir: dir };
            if (u < 1) { requestAnimationFrame(step); return; }
            flightInfoRef.current = null;
            posRef.current = to;
            setPos(to);
            bobRef.current = { t0: performance.now() };
            resolve(true);
          }
          requestAnimationFrame(step);
        });
      }

      // 飞向 home（左上角头像旁）或 down（右下角 base）。落地按目标决定隐藏 / 显示信息卡。
      async function flyTo(target) {
        if (flyingRef.current || disposedRef.current) return false;
        cancelAction();
        if (clickRef.current) clickRef.current.reset();
        clearTimeout(summonTimerRef.current); summonTimerRef.current = 0;
        const from = posRef.current;
        const to = target === 'home' ? measureHome() : measureDown();
        const dir = target === 'home' ? -1 : 1;
        hideCard();
        flyingRef.current = true; setFlying(true);
        const ok = await animateFlight(from, to, FLIGHT_MS, dir, { beats: FLIGHT_BEATS }, null);
        flyingRef.current = false; setFlying(false);
        if (!ok || disposedRef.current) return false;
        if (target === 'down') { visibleRef.current = true; setVisible(true); showCard(10000); }
        else { visibleRef.current = false; setVisible(false); }
        return true;
      }

      // 三连点左上角头像 = 召唤 / 带回（无论在哪）：
      // 隐藏 → 从头像处飞到 base，落地显示卡 10s；可见且在 base（≤24px）→ 只显示卡 7s；
      // 可见但在别处 → 取消当前行为，从当前位置飞回 base，落地显示卡 10s，不隐藏；飞行中忽略。
      function summon() {
        if (flyingRef.current || disposedRef.current) return;
        if (clickRef.current) clickRef.current.reset();
        if (!visibleRef.current) {
          cancelAction();
          clearTimeout(summonTimerRef.current);
          const from = measureHome();
          posRef.current = from; setPos(from);
          visibleRef.current = true; setVisible(true);
          summonTimerRef.current = setTimeout(function () {
            summonTimerRef.current = 0;
            if (!disposedRef.current && !flyingRef.current) void flyTo('down');
          }, 40);
          return;
        }
        const base = measureDown();
        const p = posRef.current;
        if (Math.hypot(p.x - base.x, p.y - base.y) <= HOME_EPS) {
          cancelAction();
          showCard(7000);
          return;
        }
        cancelAction();
        void flyTo('down');
      }

      async function flyToPoint(to, opts, a) {
        opts = opts || {};
        if (flyingRef.current || disposedRef.current) return false;
        const from = posRef.current;
        const dir = to.x < from.x ? -1 : 1;
        if (clickRef.current) clickRef.current.reset();
        flyingRef.current = true; setFlying(true);
        const ok = await animateFlight(from, to, opts.dur || FLIGHT_MS, dir, { beats: opts.beats || FLIGHT_BEATS, sound: opts.sound !== false }, a || null);
        flyingRef.current = false; setFlying(false);
        if (!ok || disposedRef.current) return false;
        posRef.current = to; setPos(to);
        return true;
      }

      function shoo() {
        if (flyingRef.current || !visibleRef.current || disposedRef.current) return;
        cancelAction();
        hideCard();
        const from = posRef.current;
        // A4：没有满足 ≥160px 的空白落点 → 原地不动 + 提示，绝不飞回原点/原地拍翅。
        const spot = pickBlankSpot({ avoid: from, minDist: 160 });
        if (!spot) { flashBubble('没地方可去…'); return; }
        histRef.current.pokedUntil = Date.now() + 1200;
        void flyToPoint(spot, { reason: 'shoo' });
      }

      function relocateBlocked() {
        if (flyingRef.current || !visibleRef.current || disposedRef.current) return;
        cancelAction();
        hideCard();
        const from = posRef.current;
        // A4：先找离当前位置足够远的无冲突空白点；退而求其次允许近一点的无冲突点；仍没有就原地不动。
        let spot = pickBlankSpot({ avoid: from, minDist: 120 });
        if (!spot) spot = pickBlankSpot({ minDist: 0 });
        if (!spot) return;
        void flyToPoint(spot, { reason: 'layout' });
      }

      function onPetClick(ev) {
        if (ev && ev.preventDefault) ev.preventDefault();
        if (ev && ev.stopPropagation) ev.stopPropagation();
        if (flyingRef.current || !visibleRef.current || disposedRef.current) return;
        if (!clickRef.current) return;
        clickRef.current.click(performance.now());
      }

      function onPetKeyDown(ev) {
        if (!ev) return;
        const k = ev.key;
        if (k !== 'Enter' && k !== ' ' && k !== 'Spacebar' && k !== 'Space') return;
        ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        onPetClick(ev);
      }

      // ---- Hedwig's autonomous whims ----
      function startWhim() {
        if (actionRef.current || flyingRef.current || !visibleRef.current || disposedRef.current) return;
        if (clickRef.current && clickRef.current.isPending()) return;
        const nearBottom = posRef.current.y > window.innerHeight - PET_H - 120;
        const table = [
          ['watch', 2.0],
          ['preen', 1.6],
          ['lookout', nearBottom ? 1.7 : 2.9],
          ['hunt', 1.7],
          ['nap', 0.7],
        ];
        if (nearBottom) table.push(['stroll', 2.2]);
        let total = 0;
        for (const it of table) total += it[1];
        let roll = Math.random() * total;
        let pick = table[0][0];
        for (const it of table) { roll -= it[1]; if (roll <= 0) { pick = it[0]; break; } }
        void runWhim(pick);
      }

      async function runWhim(kind) {
        if (actionRef.current || disposedRef.current) return;
        const a = beginAction(kind);
        try {
          if (kind === 'watch') await whimWatch(a);
          else if (kind === 'preen') await whimPreen(a);
          else if (kind === 'stroll') await whimStroll(a);
          else if (kind === 'lookout') await whimLookout(a);
          else if (kind === 'hunt') await whimHunt(a);
          else if (kind === 'nap') await whimNap(a);
        } catch (e) { /* ignore */ }
        endAction(a);
        if (!a.cancelled && !disposedRef.current) nextWhimRef.current = Date.now() + 3800 + Math.random() * 4800;
      }

      async function whimWatch(a) {
        const dir = Math.random() < 0.5 ? -1 : 1;
        await animParams(a, 2500, function (u) {
          return {
            tilt: 0.17 * dir * Math.sin(u * Math.PI * 2.4),
            gazeX: 0.4 * dir * Math.sin(u * Math.PI * 1.6),
            browRaise: 0.9,
            pupil: 1.06,
          };
        });
      }

      async function whimPreen(a) {
        await animParams(a, 2400, function (u, t) {
          const env = Math.sin(Math.PI * u);
          return {
            ruffle: env * (0.5 + 0.5 * Math.sin(t * 11)),
            tilt: 0.10 * Math.sin(t * 6) * env,
            beakOpen: 0.18 * env,
            eyeOpen: 0.85,
            browRaise: 0.4,
          };
        });
      }

      async function whimNap(a) {
        await animParams(a, 5200, function () {
          return { eyeOpen: 0.16, zzz: 1, tilt: 0.11, lift: 1.6, beakOpen: 0.22, pupil: 1 };
        });
      }

      async function whimStroll(a) {
        const from = posRef.current;
        const W = window.innerWidth || 1200;
        const H = window.innerHeight || 800;
        const baseY = clampNum(from.y, 6, Math.max(6, H - PET_H - 6));
        const dir0 = Math.random() < 0.5 ? -1 : 1;
        const dist = 110 + Math.random() * 150;
        const maxX = Math.max(12, W - PET_W - 12);
        function targetFor(d) {
          return { x: clampNum(from.x + d * dist, 12, maxX), y: baseY };
        }
        let to = targetFor(dir0);
        if (Math.abs(to.x - from.x) < 40) to = targetFor(-dir0);
        // B7：落点必须不在内容上（spotBlocked）；否则反向再试，仍不可用就放弃这次溜达。
        const usable = function (t) { return !!t && Math.abs(t.x - from.x) >= 40 && !spotBlocked(t); };
        if (!usable(to)) {
          const alt = targetFor(to.x >= from.x ? -1 : 1);
          if (usable(alt)) to = alt;
          else return;
        }
        const dur = 2600 + Math.random() * 900;
        const hops = 7;
        await animFrame(a, dur, function (u) {
          const e = u * u * (3 - 2 * u);
          const x = from.x + (to.x - from.x) * e;
          const hop = Math.abs(Math.sin(u * Math.PI * hops)) * 11;
          const p = { x: x, y: baseY - hop };
          posRef.current = p; setPos(p);
          actionParamsRef.current = { tilt: Math.sin(u * Math.PI * hops * 2) * 0.07, lift: 0, bounce: 0, ruffle: 0, branch: 0, grip: 0 };
        });
        if (a.cancelled || disposedRef.current || actionRef.current !== a) return;
        posRef.current = to; setPos(to); actionParamsRef.current = null;
      }

      async function whimLookout(a) {
        const from = posRef.current;
        const spot = pickBlankSpot({ avoid: from, minDist: 150 });
        // A4：没有合适空白点 → 不飞、不原地拍翅，改做原地 watch。
        if (!spot) { await whimWatch(a); return; }
        const ok = await flyToPoint(spot, { dur: FLIGHT_MS }, a);
        if (!ok || a.cancelled) return;
        await animParams(a, 4200 + Math.random() * 1500, function (u, t) {
          return { tilt: 0.17 * Math.sin(t * 1.8), browRaise: 0.8, gazeX: 0.5 * Math.sin(t * 0.9) };
        });
      }

      async function whimHunt(a) {
        const from = posRef.current;
        const W = window.innerWidth, H = window.innerHeight;
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
        const dist = 170 + Math.random() * 170;
        const px = clampNum(from.x + PET_W / 2 + Math.cos(ang) * dist, 24, W - 30);
        const py = clampNum(from.y + PET_H / 2 + Math.sin(ang) * dist, 40, H - 120);
        setPrey({ x: px, y: py });
        const cx0 = from.x + PET_W / 2, cy0 = from.y + PET_H / 2;
        const gx = clampNum((px - cx0) / 220, -0.85, 0.85);
        const gy = clampNum((py - cy0) / 220, -0.85, 0.85);
        await animParams(a, 800, function (u, t) {
          const wig = Math.sin(t * 18) * 0.02 * Math.sin(Math.PI * u);
          return { eyeOpen: 0.62, pupil: 1.18, tilt: -0.06 + wig, lift: 4 * Math.sin(Math.PI * u), browIn: 1.2, browOut: -0.4, gazeX: gx, gazeY: gy, beakOpen: 0.05 };
        });
        if (a.cancelled) return;
        const target = { x: clampNum(px - PET_W / 2, 8, W - PET_W - 8), y: clampNum(py - PET_H / 2, 8, H - PET_H - 8) };
        const ok = await flyToPoint(target, { dur: 900, beats: 4 }, a);
        if (!ok || a.cancelled) return;
        setPrey(null);
        setCatchFx({ x: px, y: py });
        await animParams(a, 700, function () {
          return { bounce: 1, beakOpen: 0.7, blush: 0.5, eyeOpen: 1.05, gazeX: 0, gazeY: 0 };
        });
        if (!a.cancelled) setCatchFx(null);
        if (a.cancelled) return;
        await flyToPoint(from, { dur: 1700, beats: 4 }, a);
      }

      const scale = flying ? 0.9 : 1;

      const snap = latestRef.current || {};
      const s = snap.data || { ok: false };
      const agg = snap.agg || { sessions: 0, tokens: 0, cost: 0, priced: 0, unpriced: 0 };
      const bal = balance || balanceRef.current;
      let balLine = '余额：正在读取…';
      if (bal) {
        if (bal.status === 'ready') balLine = '余额：' + walletText(bal.wallets, bal.bonus);
        else if (bal.status === 'signed-out') balLine = '余额：未登录开放平台账号';
        else if (bal.status === 'error') balLine = '余额：读取失败（稍后自动重试）';
      }
      const nowMs = Date.now();
      const cost = summarizeCost({ data: s, agg: agg }, nowMs);
      const lines = s.ok ? [
        '本会话 ' + fmtTokens(s.total) + ' tokens · ' + s.turns + ' 轮 · ' + s.steps + ' 步',
        '上下文 ' + Math.round((s.ratio || 0) * 100) + '% · LLM ' + fmtDur(s.llmMs) + ' · 共 ' + s.turns + ' 轮',
        '本机累计 ' + fmtTokens(agg.tokens) + ' tokens · ' + (agg.sessions || 0) + ' 个会话',
      ] : ['未读到当前会话数据'];
      const costLines = [cost.costLine];
      if (cost.cacheLine) costLines.push(cost.cacheLine);
      costLines.push(cost.totalLine);

      if (!visible) return null;

      const W = window.innerWidth || 1200;
      const H = window.innerHeight || 800;
      const cardVisible = card && !flying;
      const cardPos = cardLayout(pos, W, H);
      const cardStyle = {
        left: cardPos.left + 'px',
        width: cardPos.width + 'px',
        boxSizing: 'border-box',
        maxHeight: cardPos.maxHeight + 'px',
        overflow: 'hidden',
      };
      if (cardPos.above) cardStyle.bottom = cardPos.bottom + 'px';
      else cardStyle.top = cardPos.top + 'px';

      const cardNode = cardVisible ? h('div', {
        'data-face-pet-card': '1',
        style: Object.assign({
          position: 'fixed', zIndex: 99998, pointerEvents: 'none',
          padding: '12px 15px 10px', borderRadius: '14px',
          background: 'linear-gradient(180deg, #fdf8e8 0%, #f5ebd2 100%)',
          border: '1px solid #c9a34e',
          boxShadow: '0 12px 32px rgba(20,12,40,0.35), inset 0 0 0 1px rgba(255,255,255,0.5)',
          color: '#3a2c12',
          font: '12px/1.68 "Microsoft YaHei", "Segoe UI", sans-serif',
        }, cardStyle),
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, fontSize: '13px', marginBottom: '4px', letterSpacing: '0.03em' } },
          h('span', { style: { fontSize: '15px' } }, '🦉'),
          h('span', null, '海德薇捎来的消息')
        ),
        h('div', { style: { fontWeight: 700, color: '#7a5512' } }, balLine),
        lines.map(function (line, i) { return h('div', { key: i }, line); }),
        h('div', { style: { marginTop: '6px', paddingTop: '5px', borderTop: '1px dashed rgba(150,110,40,0.35)' } },
          h('div', { style: { fontWeight: 700, color: '#7a5512' } }, costLines[0]),
          costLines.slice(1).map(function (line, i) { return h('div', { key: 'cost' + i, style: { color: '#5b4418' } }, line); })
        ),
        h('div', { style: { marginTop: '6px', paddingTop: '5px', borderTop: '1px dashed rgba(150,110,40,0.35)', fontSize: '11px', opacity: 0.72 } },
          h('div', null, '单击 = 看这份用量与花费 · 双击 = 赶我去别处 · 三连点 = 回家 · 连点三下左上角头像 = 叫回 / 召唤'),
          h('div', null, '按官方价目估算，非账单 · 数据仅在本机计算')
        )
      ) : null;

      const style = {
        position: 'fixed',
        left: pos.x + 'px',
        top: pos.y + 'px',
        width: PET_W + 'px',
        height: PET_H + 'px',
        zIndex: 99990,
        transform: 'scale(' + scale + ')',
        transformOrigin: 'top left',
        cursor: flying ? 'default' : 'pointer',
        pointerEvents: flying ? 'none' : 'auto',
        userSelect: 'none',
        filter: 'drop-shadow(0 6px 10px rgba(30,20,60,0.28))',
      };

      const preyNode = prey ? h('div', {
        'data-face-pet-prey': '1',
        style: {
          position: 'fixed', left: prey.x + 'px', top: prey.y + 'px', zIndex: 99989, pointerEvents: 'none',
          transform: 'translate(-50%,-50%)', fontSize: '16px', lineHeight: '16px', color: '#ffe9a8',
          textShadow: '0 0 10px rgba(255,220,120,0.95), 0 0 22px rgba(255,190,80,0.6)',
          animation: 'petMothFloat 1.5s ease-in-out infinite',
        },
      }, '✦') : null;

      const catchNode = catchFx ? h('div', {
        'data-face-pet-catch': '1',
        style: {
          position: 'fixed', left: catchFx.x + 'px', top: catchFx.y + 'px', zIndex: 99995, pointerEvents: 'none',
          transform: 'translate(-50%,-50%)', fontSize: '22px', color: '#ffd66b',
          textShadow: '0 0 12px rgba(255,220,120,0.95)',
        },
      }, '✨') : null;

      return h(React.Fragment, null,
        h('style', { key: 'pet-whim-css' }, '@keyframes petMothFloat{0%,100%{transform:translate(-50%,-50%) translateY(0)}50%{transform:translate(-50%,-50%) translateY(-5px)}}'),
        preyNode,
        catchNode,
        h('div', {
          'data-face-pet-entity': '1',
          role: 'button',
          tabIndex: 0,
          'aria-label': '海德薇：单击看用量与花费 · 双击赶去别处 · 三连点回家 · 连点三下左上角头像 = 叫回 / 召唤',
          style: style,
          onClick: onPetClick,
          onKeyDown: onPetKeyDown,
          title: '海德薇：单击看用量与花费 · 双击赶去别处 · 三连点回家 · 连点三下左上角头像 = 叫回 / 召唤',
        }, h('canvas', {
          ref: canvasRef,
          width: PET_W * 2, height: PET_W * 2,
          style: { width: PET_W + 'px', height: PET_W + 'px', display: 'block' },
        })),
        bubble ? (createPortal ? createPortal(h('div', {
          'data-face-pet-bubble': '1',
          style: {
            position: 'fixed', left: (pos.x - 40) + 'px', top: (pos.y - 30) + 'px', zIndex: 99999,
            pointerEvents: 'none', background: 'rgba(16,12,38,0.92)', color: '#ffe9a8',
            border: '1px solid rgba(246,212,124,0.55)', borderRadius: '10px', padding: '5px 10px',
            font: '12px "Microsoft YaHei", sans-serif', whiteSpace: 'nowrap',
          },
        }, bubble), document.body) : bubble) : null,
        cardNode ? (createPortal ? createPortal(cardNode, document.body) : cardNode) : null
      );
    }

    // 纯逻辑 / 关键阈值集中暴露给契约测试（测试用 vm 加载本文件后取 __test）；组件内部只使用这一份实现。
    const __test = {
      CLICK_GAP_MS: CLICK_GAP_MS,
      CLICK_ACTION_LOCK_MS: CLICK_ACTION_LOCK_MS,
      SCAN_TTL_MS: SCAN_TTL_MS,
      HOME_EPS: HOME_EPS,
      CARD_W: CARD_W,
      CARD_EST_H: CARD_EST_H,
      FLIGHT_MS: FLIGHT_MS,
      FLIGHT_BEATS: FLIGHT_BEATS,
      PRICE_TABLE_CNY: PRICE_TABLE_CNY,
      PEAK_HOLIDAYS: PEAK_HOLIDAYS.slice(),
      PEAK_EFFECTIVE_AT: PEAK_EFFECTIVE_AT,
      WEEKEND_OFFPEAK_EFFECTIVE_AT: WEEKEND_OFFPEAK_EFFECTIVE_AT,
      PET_BLOCK_SELECTOR: PET_BLOCK_SELECTOR,
      modelInfo: modelInfo,
      priceForModel: priceForModel,
      isPeakAt: isPeakAt,
      peakPhaseAt: peakPhaseAt,
      estimateCost: estimateCost,
      summarizeCost: summarizeCost,
      fmtCny: fmtCny,
      fmtTokens: fmtTokens,
      normalizeTokens: normalizeTokens,
      tokenTotal: tokenTotal,
      cardLayout: cardLayout,
      walletText: walletText,
      createClickMachine: createClickMachine,
      computeBlankSpots: computeBlankSpots,
      pickBlankSpot: pickBlankSpot,
      spotBlocked: spotBlocked,
      collectObstacleRects: collectObstacleRects,
      getObstacleRects: getObstacleRects,
      invalidateObstacleCache: invalidateObstacleCache,
      whenIdle: whenIdle,
      readSession: readSession,
      readModelSelection: readModelSelection,
      pickMainSession: pickMainSession,
      aggregateSessions: aggregateSessions,
      buildLines: buildLines,
      flightPoint: flightPoint,
      clampNum: clampNum,
    };

    return {
      inject: ['slots', 'remote', 'remote.account'],
      __test: __test,
      apply(ctx) {
        function accountMeta() {
          let version = '0.0.0';
          try {
            if (typeof process !== 'undefined' && process.env && process.env.DSH_CLIENT_VERSION) version = process.env.DSH_CLIENT_VERSION;
          } catch (e) { /* ignore */ }
          let locale = 'zh-CN';
          try { if (typeof navigator !== 'undefined' && navigator.language) locale = navigator.language; } catch (e) { /* ignore */ }
          return { version: version, locale: locale, timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 };
        }

        async function loadBalance() {
          try {
            const res = await ctx.remote.account.getBalance(accountMeta());
            if (!res || !res.ok) return { status: 'error', at: Date.now() };
            const v = res.value;
            if (v === null || v === undefined) return { status: 'signed-out', at: Date.now() };
            if (v.status !== 'ready') return { status: 'error', at: Date.now() };
            return { status: 'ready', wallets: v.value || [], bonus: v.bonusWallets || [], at: Date.now() };
          } catch (e) {
            return { status: 'error', at: Date.now() };
          }
        }

        ctx.slots.inject('sidebar.brand.mark', function () {
          return ctx.slots.register({
            name: 'sidebar.brand.mark',
            priority: -10,
            label: '魔法宠物头像',
          }, FaceAvatar);
        });

        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register({
            name: 'shell.overlay',
            id: 'face-pet-entity',
            order: 80,
            inject: function () { return { loadBalance: loadBalance }; },
          }, FacePetEntity);
        });
      },
    };
  },
});
