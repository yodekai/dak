const C = require('../../shared/constants');

// Server-simulated 8-ball. Local coords 0..W, 0..H (rendered into UPPER_LOUNGE.POOL_TABLE).
class Pool {
  constructor() {
    const P = C.POOL;
    this.W = P.W; this.H = P.H; this.r = P.ballR;
    this.pockets = this._pockets();
    this.reset();
  }
  _pockets() {
    const m = C.POOL.cushion * 0.62;
    return [
      { x: m, y: m }, { x: this.W / 2, y: m * 0.35 }, { x: this.W - m, y: m },
      { x: m, y: this.H - m }, { x: this.W / 2, y: this.H - m * 0.35 }, { x: this.W - m, y: this.H - m },
    ];
  }
  reset() {
    const r = this.r;
    this.balls = [];
    this.balls.push({ n: 0, x: this.W * 0.26, y: this.H / 2, vx: 0, vy: 0, pot: false });
    const apexX = this.W * 0.64, apexY = this.H / 2, d = r * 2 + 0.35;
    const order = [1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 6, 13, 7, 14, 15]; // 8 in the middle
    let idx = 0;
    for (let col = 0; col < 5; col++)
      for (let row = 0; row <= col; row++) {
        const n = order[idx++];
        this.balls.push({ n, x: apexX + col * d * 0.87, y: apexY + (row - col / 2) * d, vx: 0, vy: 0, pot: false });
      }
    this.turn = 0;
    this.groups = [null, null];
    this.phase = 'aim';
    this.ballInHand = false;
    this.winner = null;
    this._potted = []; this._firstHit = null; this._scratch = false; this._railHit = false;
    this._isBreak = true; this._breakPlaced = false; this._cuePlaced = false; this._shotBy = 0;
    this.msg = 'BREAK';
    this.rev = (this.rev || 0) + 1;
  }
  shoot(angle, power) {
    if (this.phase !== 'aim') return false;
    // Ball-in-hand stays live while positioning; the first actual shot commits placement.
    if (this.ballInHand && !this._cuePlaced) return false;
    const cue = this.balls.find(b => b.n === 0); if (!cue || cue.pot) return false;
    if (this.ballInHand) this.ballInHand = false;
    if (this._isBreak) this._breakPlaced = true;
    power = Math.max(0.06, Math.min(1, power));
    const v = power * C.POOL.maxPower;
    cue.vx = Math.cos(angle) * v; cue.vy = Math.sin(angle) * v;
    this.phase = 'sim'; this._potted = []; this._firstHit = null; this._scratch = false; this._railHit = false; this._shotBy = this.turn; this.msg = '';
    this._strikeSeat = this.turn; this._strikeAt = Date.now();
    return true;
  }
  placeCue(x, y) {
    // Reposition as many times as desired while ball-in-hand or before the break shot.
    if (this.phase !== 'aim' || (!this.ballInHand && !this._isBreak)) return false;
    const r = this.r;
    x = Math.max(r + 2, Math.min(this.W - r - 2, x));
    if (this._isBreak) x = Math.min(x, this.W * 0.45);   // break kitchen: freely position cue ball on the head side
    y = Math.max(r + 2, Math.min(this.H - r - 2, y));
    for (const b of this.balls) if (b.n !== 0 && !b.pot && Math.hypot(b.x - x, b.y - y) < r * 2 + 0.5) return false;
    const cue = this.balls.find(b => b.n === 0);
    cue.x = x; cue.y = y; cue.vx = 0; cue.vy = 0; cue.pot = false;
    this._cuePlaced = true;
    this.msg = this.ballInHand ? 'BALL IN HAND' : this.msg;
    return true;
  }
  step(dt) {
    if (this.phase !== 'sim') return;
    const P = C.POOL, r = this.r, sub = 3, sdt = dt / sub;
    for (let s = 0; s < sub; s++) {
      for (const b of this.balls) {
        if (b.pot) continue;
        b.x += b.vx * sdt; b.y += b.vy * sdt;
        b.vx *= P.friction; b.vy *= P.friction;

        // Rail physics and rendered cushions share the same inner edge:
        // cushion + ball radius. Resolve BEFORE zeroing low velocity, otherwise a slow ball
        // can penetrate the rail, get velocity snapped to 0, and sit there forever.
        const minX=r+P.cushion,maxX=this.W-r-P.cushion;
        const minY=r+P.cushion,maxY=this.H-r-P.cushion;

        // Pocket mouths are only open when the ball is genuinely entering a pocket mouth.
        // A broad radial "no rail" zone caused edge hangers; this narrow directional test does not.
        let mouth=null,mouthD=Infinity;
        for(const pk of this.pockets){
          const dx=pk.x-b.x,dy=pk.y-b.y,d=Math.hypot(dx,dy);
          if(d<mouthD){mouthD=d;mouth=pk;}
        }
        const towardMouth=mouth && mouthD<P.pocketR*1.55 &&
          ((mouth.x-b.x)*b.vx+(mouth.y-b.y)*b.vy)>0;
        const openMouth=!!towardMouth;

        const rebound=(v,sign)=>{
          const mag=Math.max(Math.abs(v)*.92,P.stopV*1.35);
          return sign*mag;
        };
        if(!openMouth){
          if(b.x<minX){b.x=minX;b.vx=rebound(b.vx,1);this._railHit=true;}
          if(b.x>maxX){b.x=maxX;b.vx=rebound(b.vx,-1);this._railHit=true;}
          if(b.y<minY){b.y=minY;b.vy=rebound(b.vy,1);this._railHit=true;}
          if(b.y>maxY){b.y=maxY;b.vy=rebound(b.vy,-1);this._railHit=true;}
        }else{
          // Keep a ball moving through a true pocket mouth instead of allowing it to stall
          // between the visual pocket and the functional capture radius.
          const nx=(mouth.x-b.x)/(mouthD||1),ny=(mouth.y-b.y)/(mouthD||1);
          const sp=Math.hypot(b.vx,b.vy);
          if(sp<P.stopV*1.5){b.vx=nx*P.stopV*1.6;b.vy=ny*P.stopV*1.6;}
          b.x=Math.max(r*.4,Math.min(this.W-r*.4,b.x));
          b.y=Math.max(r*.4,Math.min(this.H-r*.4,b.y));
        }

        // Stop only after rail/pocket-mouth resolution.
        if(Math.abs(b.vx)<.5)b.vx=0;if(Math.abs(b.vy)<.5)b.vy=0;
        if(Math.hypot(b.vx,b.vy)<P.stopV){b.vx=0;b.vy=0;}
      }
      for (let i = 0; i < this.balls.length; i++) {
        const a = this.balls[i]; if (a.pot) continue;
        for (let j = i + 1; j < this.balls.length; j++) {
          const b = this.balls[j]; if (b.pot) continue;
          const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
          if (dist > 0 && dist < r * 2) {
            const nx = dx / dist, ny = dy / dist, overlap = r * 2 - dist;
            a.x -= nx * overlap / 2; a.y -= ny * overlap / 2; b.x += nx * overlap / 2; b.y += ny * overlap / 2;
            const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (vn < 0) {
              a.vx += nx * vn; a.vy += ny * vn; b.vx -= nx * vn; b.vy -= ny * vn;
              if (this._firstHit === null) { if (a.n === 0) this._firstHit = b.n; else if (b.n === 0) this._firstHit = a.n; }
            }
          }
        }
      }
      for (const b of this.balls) {
        if (b.pot) continue;
        for (const pk of this.pockets) if (Math.hypot(b.x - pk.x, b.y - pk.y) < P.pocketR) {
          b.pot = true; b.vx = 0; b.vy = 0;
          if (b.n === 0) this._scratch = true; else this._potted.push(b.n);
          break;
        }
      }
    }
    const stopped = !this.balls.some(b => !b.pot && (b.vx || b.vy));
    if (stopped) {
      // Safety: a ball must never come to rest outside the rails (unhittable). Pot true hangers,
      // otherwise nudge back onto the felt.
      const minX = r + P.cushion, maxX = this.W - r - P.cushion;
      const minY = r + P.cushion, maxY = this.H - r - P.cushion;
      for (const b of this.balls) {
        if (b.pot) continue;
        if (b.x < minX || b.x > maxX || b.y < minY || b.y > maxY) {
          const inPocket = this.pockets.some(pk => Math.hypot(b.x - pk.x, b.y - pk.y) < P.pocketR * 1.3);
          if (inPocket) { b.pot = true; b.vx = 0; b.vy = 0; if (b.n === 0) this._scratch = true; else if (!this._potted.includes(b.n)) this._potted.push(b.n); }
          else { b.x = Math.max(minX, Math.min(maxX, b.x)); b.y = Math.max(minY, Math.min(maxY, b.y)); }
        }
      }
      this._resolve();
    }
  }
  _resolve() {
    const potted = this._potted, me = this.turn, opp = 1 - me;
    const solids = potted.filter(n => n >= 1 && n <= 7);
    const stripes = potted.filter(n => n >= 9 && n <= 15);
    const eight = potted.includes(8);
    const wasBreak = this._isBreak;
    const grp = this.groups[me];                 // this player's group (may be null = open table)
    // A group ball was "in play before this shot" if it's still up, or it was potted THIS shot.
    const hadGroupBallsBefore = (g) => this.balls.some(b =>
      ((g === 'solid' && b.n >= 1 && b.n <= 7) || (g === 'stripe' && b.n >= 9 && b.n <= 15)) &&
      (!b.pot || potted.includes(b.n)));
    const onEight = grp && !hadGroupBallsBefore(grp);   // group already clear entering this shot → must play the 8

    // ── Legal-contact check (only matters once the table has groups) ──
    let badContact = false;
    if (this._firstHit === null) badContact = true;   // hit nothing
    else if (grp) {
      const fh = this._firstHit;
      if (onEight) { if (fh !== 8) badContact = true; }                 // must strike the 8 first
      else {
        const fhIsMine = (grp === 'solid' && fh >= 1 && fh <= 7) || (grp === 'stripe' && fh >= 9 && fh <= 15);
        if (!fhIsMine) badContact = true;                              // struck wrong group / the 8 early
      }
    }
    // No-rail rule: if nothing was pocketed and nothing hit a rail after contact → foul.
    const noRailFoul = potted.length === 0 && !this._railHit && this._firstHit !== null;
    const foul = this._scratch || badContact || noRailFoul;

    // ── 8-ball outcome (takes priority) ──
    if (eight) {
      const legalEightWin = onEight && !foul && !this._scratch;
      this.phase = 'over';
      this.winner = legalEightWin ? me : opp;
      this.msg = legalEightWin ? '8-BALL · WIN' : (this._scratch ? '8-BALL + SCRATCH · LOSE' : '8-BALL EARLY · LOSE');
      this._isBreak = false;
      return;
    }

    // ── Group assignment (never on the break; only on a clean, single-group pot) ──
    if (!wasBreak && grp === null && !foul && (solids.length || stripes.length)) {
      let g = null;
      if (solids.length && !stripes.length) g = 'solid';
      else if (stripes.length && !solids.length) g = 'stripe';
      // if both groups fell on one open-table shot, table stays open (no assignment)
      if (g) { this.groups[me] = g; this.groups[opp] = g === 'solid' ? 'stripe' : 'solid'; }
    }

    // Did the shooter legally pot one of their own? (open table: any object ball counts)
    const nowGrp = this.groups[me];
    let pottedOwn;
    if (nowGrp === 'solid') pottedOwn = solids.length > 0;
    else if (nowGrp === 'stripe') pottedOwn = stripes.length > 0;
    else pottedOwn = (solids.length + stripes.length) > 0;   // open table

    this._isBreak = false;

    if (foul) {
      const cue = this.balls.find(b => b.n === 0);
      if (cue) { cue.pot = false; cue.x = this.W * 0.26; cue.y = this.H / 2; cue.vx = 0; cue.vy = 0; }
      this.turn = opp; this.ballInHand = true; this._cuePlaced = false; this.phase = 'aim';
      this.msg = this._scratch ? 'SCRATCH · BALL IN HAND' : 'FOUL · BALL IN HAND';
    } else if (pottedOwn) {
      this.turn = me; this.phase = 'aim'; this.msg = 'POTTED · AGAIN';
    } else {
      this.turn = opp; this.phase = 'aim'; this.msg = 'TURN OVER';
    }
    this._potted = []; this._firstHit = null; this._scratch = false; this._railHit = false;
  }
  snap() {
    return {
      balls: this.balls.map(b => ({ n: b.n, x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, pot: b.pot })),
      turn: this.turn, groups: this.groups, phase: this.phase,
      ballInHand: this.ballInHand, isBreak: this._isBreak, breakPlaceable: !!(this._isBreak && !this._breakPlaced), winner: this.winner, msg: this.msg,
      strikeSeat: this._strikeSeat === undefined ? -1 : this._strikeSeat,
      strikeAge: this._strikeAt ? (Date.now() - this._strikeAt) : 99999,
    };
  }
}
module.exports = Pool;
