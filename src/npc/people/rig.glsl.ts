/**
 * Vertex-shader skeleton shared by the crowd, pedestrians and everything they hold.
 * Part ids: 0 torso, 1 head, 2/3 arm+forearm L, 4/5 R, 6/7 thigh+shin L, 8/9 R. Left is +X, forward +Z.
 *
 * Arms are (flex, abduct, twist, elbow): flex swings the arm forward and up, abduct lifts it sideways, twist turns
 * a bent forearm inwards. Zero is hanging straight down, whatever A-pose the mesh was authored in.
 */
export const RIG_GLSL = /* glsl */ `
#ifdef HELD
// held things are drawn for all body types at once, so the pivots become per-instance
uniform vec3 uPivAll[54];
vec3 uPiv[9];
void loadPivots(int variant) { for (int i = 0; i < 9; i++) uPiv[i] = uPivAll[variant * 9 + i]; }
#else
uniform vec3 uPiv[9];
#endif
uniform vec2 uHand; // shoulder to wrist, size of the hand
uniform vec4 uRestL, uRestR;
struct Pose {
  vec3 pelvis;   // world position of the pelvis centre
  vec4 root;     // world orientation about it
  vec4 torso, head;
  vec4 armL, armR; // flex, abduct, twist, elbow
  vec4 legs;     // flex L, abduct L, flex R, abduct R
  vec2 knees;
  vec2 feet;     // ankle, added to the pitch of the shin
  vec2 grip;     // 0 relaxed hand .. 1 closed, L and R
  float scale;
};
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec4 qmul(vec4 a, vec4 b) { return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz)); }
vec4 qx(float a) { return vec4(sin(a * 0.5), 0.0, 0.0, cos(a * 0.5)); }
vec4 qy(float a) { return vec4(0.0, sin(a * 0.5), 0.0, cos(a * 0.5)); }
vec4 qz(float a) { return vec4(0.0, 0.0, sin(a * 0.5), cos(a * 0.5)); }
vec4 armQ(vec4 a, float side) { return qmul(qx(-a.x), qmul(qz(side * a.y), qy(-side * a.z))); }

/** Bone space of a hand: palm position, plus the rotation carrying local +Y along the forearm towards the fingers. */
void handFrame(Pose P, float side, out vec3 at, out vec4 q) {
  vec3 S = side > 0.0 ? uPiv[1] : uPiv[3], E = side > 0.0 ? uPiv[2] : uPiv[4];
  vec4 a = side > 0.0 ? P.armL : P.armR;
  float upper = distance(S, E);
  vec4 qa = armQ(a, side);
  vec4 qe = qmul(qa, qx(-a.w));
  vec3 elbow = S + qrot(qa, vec3(0.0, -upper, 0.0));
  // the hollow of the curled fingers: past the wrist and off the forearm's axis on the palm side, which faces the body
  vec3 p = elbow + qrot(qe, vec3(-0.028 * side, -upper * 1.06, 0.004));
  vec3 C = 0.5 * (uPiv[5] + uPiv[7]);
  p = C + qrot(P.torso, p - C);
  at = P.pelvis + qrot(P.root, p - C) * P.scale;
  q = qmul(P.root, qmul(P.torso, qmul(qe, qx(3.14159265))));
}

/** The fingers close round whatever the hand holds, on two hinges: the knuckles and the middle joints. The thumb already lies along it. */
void curlFingers(float grip, float side, inout vec3 q, inout vec3 n) {
  // hand axes as blender/extras/people.py builds them: a along the fingers, c towards the back of the hand, r towards the thumb
  const float ct = 0.9511, st = -0.3090;
  float x = side * q.x, z = q.z - 0.012, a = (-q.y - uHand.x) / uHand.y, r = (x * st + z * ct) / uHand.y, c = (x * ct - z * st) / uHand.y;
  if (a < 0.08 || r > 0.042) return;
  float k1 = grip * 1.1 * smoothstep(0.084, 0.102, a), k2 = grip * 1.15 * smoothstep(0.112, 0.136, a);
  mat2 r1 = mat2(cos(k1), -sin(k1), sin(k1), cos(k1)), r2 = mat2(cos(k2), -sin(k2), sin(k2), cos(k2));
  const vec2 h1 = vec2(0.088, -0.003), h2 = vec2(0.124, -0.016);
  vec2 p = h1 + r1 * (h2 + r2 * (vec2(a, c) - h2) - h1), m = r1 * (r2 * vec2(-n.y, side * n.x * ct - n.z * st));
  float mr = side * n.x * st + n.z * ct;
  q = vec3(side * (p.y * ct + r * st) * uHand.y, -uHand.x - p.x * uHand.y, 0.012 + (r * ct - p.y * st) * uHand.y);
  n = vec3(side * (m.y * ct + mr * st), -m.x, mr * ct - m.y * st);
}

void poseVertex(Pose P, float part, inout vec3 p, inout vec3 n) {
  vec3 C = 0.5 * (uPiv[5] + uPiv[7]);
  if (part > 5.5) {
    bool left = part < 7.5;
    vec3 H = left ? uPiv[5] : uPiv[7], K = left ? uPiv[6] : uPiv[8];
    vec2 leg = left ? P.legs.xy : P.legs.zw;
    float knee = left ? P.knees.x : P.knees.y;
    float foot = left ? P.feet.x : P.feet.y;
    if (foot != 0.0) { vec3 A = vec3(H.x, 0.075, -0.012); vec4 qf = qx(foot * smoothstep(0.115, 0.055, p.y)); p = A + qrot(qf, p - A); n = qrot(qf, n); }
    // both sides of the joint share the bend, so the mesh stays closed
    vec4 qk = qx(knee * smoothstep(0.07, -0.07, p.y - K.y));
    p = K + qrot(qk, p - K); n = qrot(qk, n);
    vec4 qt = qmul(qx(-leg.x), qz((left ? 1.0 : -1.0) * leg.y));
    p = H + qrot(qt, p - H); n = qrot(qt, n);
  } else {
    vec3 rest0 = p, normal0 = n;
    if (part > 1.5) {
      bool left = part < 3.5;
      float side = left ? 1.0 : -1.0;
      vec3 S = left ? uPiv[1] : uPiv[3], E = left ? uPiv[2] : uPiv[4];
      vec4 a = left ? P.armL : P.armR, rest = left ? uRestL : uRestR;
      vec3 q = qrot(rest, p - S); n = qrot(rest, n);
      float grip = left ? P.grip.x : P.grip.y;
      if (grip > 0.0) curlFingers(grip, side, q, n);
      vec3 e = vec3(0.0, -distance(S, E), 0.0);
      vec4 qe = qx(-a.w * smoothstep(0.055, -0.055, q.y - e.y));
      q = e + qrot(qe, q - e); n = qrot(qe, n);
      vec4 qa = armQ(a, side);
      p = S + qrot(qa, q); n = qrot(qa, n);
    } else if (part > 0.5) {
      vec4 qh = P.head;
      p = uPiv[0] + qrot(qh, p - uPiv[0]); n = qrot(qh, n);
    }
    p = C + qrot(P.torso, p - C); n = qrot(P.torso, n);
    // in front the cloth is lifted by the thigh from the hip down; behind, the seat of the trousers has to stay
    float ahead = smoothstep(0.0, 0.06, rest0.z), hang = part < 0.5 ? 1.0 - smoothstep(-0.17 + 0.05 * ahead, -0.06 + 0.08 * ahead, rest0.y - C.y) : 0.0;
    if (hang > 0.0) {
      // skirts and coat tails go with the thighs, half each and shared across the middle
      vec4 ql = qmul(qx(-P.legs.x), qz(P.legs.y)), qr = qmul(qx(-P.legs.z), qz(-P.legs.w));
      float k = smoothstep(-0.07, 0.07, rest0.x);
      p = mix(p, mix(uPiv[7] + qrot(qr, rest0 - uPiv[7]), uPiv[5] + qrot(ql, rest0 - uPiv[5]), k), hang);
      n = normalize(mix(n, mix(qrot(qr, normal0), qrot(ql, normal0), k), hang));
    }
  }
  p = P.pelvis + qrot(P.root, p - C) * P.scale;
  n = qrot(P.root, n);
}
`

/** Everything a spectator does, decided in the shader from a handful of uniforms: who is near, what just happened. */
export const CROWD_GLSL = /* glsl */ `
uniform highp sampler2D uCrowd;
uniform vec4 uCars[6];     // x, z, velocity x, z
uniform float uCarW[6];    // how exciting this car is
uniform vec4 uEv[6];       // x, z, start time, level
uniform vec2 uEvK[6];      // kind: 0 cheer, 1 gasp, 2 wave; duration
uniform vec4 uMood;        // excitement everywhere, share standing, Mexican wave front x, wave strength
uniform float uTime, uRain;
struct Fan { vec3 at; float yaw, scale, seed; int flags; vec4 cols; float excite, cheer, gasp, wave, stand, rain; vec3 look; float lookW; };
const int SEATED = 1, FLAG = 2, PHONE = 4, UMBRELLA = 8, PONCHO = 16, HOOD = 32, DRY = 64;
float hash1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }

Fan readFan(float id) {
  int i = int(id + 0.5) * 3;
  ivec2 t = ivec2(i % 768, i / 768);
  vec4 a = texelFetch(uCrowd, t, 0), b = texelFetch(uCrowd, t + ivec2(1, 0), 0);
  Fan f;
  f.at = a.xyz; f.yaw = a.w; f.scale = b.x; f.seed = b.y; f.flags = int(b.z + 0.5); f.cols = texelFetch(uCrowd, t + ivec2(2, 0), 0);
  float s1 = hash1(f.seed + 1.0), s2 = hash1(f.seed + 2.0), s3 = hash1(f.seed + 3.0);
  f.excite = uMood.x * (0.65 + 0.5 * s1); f.cheer = 0.0; f.gasp = 0.0; f.wave = 0.0; f.lookW = 0.0; f.look = vec3(0.0);
  float bestLook = 0.0;
  for (int k = 0; k < 6; k++) {
    if (uCarW[k] > 0.0) {
      // everyone notices a little later than the next person: follow where the car was
      vec2 c = uCars[k].xy - uCars[k].zw * (0.08 + 0.35 * s1);
      float d = distance(c, f.at.xz);
      f.excite = max(f.excite, uCarW[k] * (1.0 - smoothstep(16.0 + 14.0 * s2, 58.0 + 26.0 * s3, d)));
      float w = uCarW[k] * (1.0 - smoothstep(70.0, 130.0, d)) / (12.0 + d);
      if (w > bestLook) { bestLook = w; f.look = vec3(c.x, 0.6, c.y); f.lookW = 1.0 - smoothstep(70.0, 130.0, d); }
    }
    if (uEv[k].w > 0.0) {
      float d = distance(uEv[k].xy, f.at.xz), age = uTime - uEv[k].z - 0.05 - 0.45 * s2 - d * 0.004, dur = uEvK[k].y * (0.75 + 0.5 * s3);
      float e = smoothstep(0.0, 0.28, age) * (1.0 - smoothstep(dur * 0.65, dur, age)) * (1.0 - smoothstep(25.0 + 55.0 * uEv[k].w, 45.0 + 95.0 * uEv[k].w, d)) * min(1.0, 0.45 + uEv[k].w);
      if (uEvK[k].x < 0.5) f.cheer = max(f.cheer, e); else if (uEvK[k].x < 1.5) f.gasp = max(f.gasp, e); else f.wave = max(f.wave, e);
    }
  }
  f.excite = max(f.excite, f.cheer) * (1.0 - 0.9 * f.gasp);
  f.rain = (f.flags & DRY) != 0 ? 0.0 : smoothstep(0.08 + 0.25 * s3, 0.2 + 0.3 * s3, uRain);
  float front = (f.at.x + 1.5 * s2 - uMood.z) / 4.5, bump = f.at.z > 395.0 ? uMood.w * exp(-front * front) : 0.0;
  float th = 0.25 + 0.4 * s2;
  f.stand = (f.flags & SEATED) == 0 ? 1.0 : clamp(max(max(smoothstep(th, th + 0.22, f.excite), step(s3, uMood.y)), max(bump, smoothstep(0.2, 0.6, f.gasp) * step(s1, 0.75))), 0.0, 1.0);
  f.cheer = max(smoothstep(0.35 + 0.25 * s1, 0.7 + 0.25 * s1, f.excite), bump);
  if (bump > 0.25) f.wave = -bump; // negative marks the stadium wave: both arms straight up, no clapping
  return f;
}

Pose crowdPose(Fan f) {
  float s4 = hash1(f.seed + 4.0), s5 = hash1(f.seed + 5.0), s6 = hash1(f.seed + 6.0), ph = f.seed * 6.2831853;
  // idle life: a new small activity every 7 to 12 seconds, eased in and out
  float T = 7.0 + 5.0 * s5, slot = uTime / T + s6 * 17.0, k = floor(slot), u = fract(slot);
  float act = hash1(f.seed * 3.1 + k), env = smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.86, 1.0, u));
  bool seated = (f.flags & SEATED) != 0;
  float breathe = sin(uTime * (1.3 + 0.4 * s5) + ph);

  vec4 L = mix(vec4(0.38 + 0.14 * s4, 0.05 + 0.1 * s6, 0.4, 0.72 + 0.12 * s5), vec4(0.04, 0.1, 0.1, 0.22), f.stand), R = L;
  float headYaw = 0.0, headPitch = 0.06, headRoll = 0.0, lean = mix(0.05, 0.0, f.stand), twist = 0.0, side = 0.0;
  if (act < 0.2) { headYaw = (s4 - 0.5) * 1.7 * env; }                                         // looks around
  else if (act < 0.4) { float d = s4 < 0.5 ? 1.0 : -1.0; headYaw = d * 1.05 * env; side = -d * 0.1 * env; twist = d * 0.15 * env; vec4 g = vec4(0.65, 0.2, 0.25, 1.35 + 0.35 * sin(uTime * 3.1 + ph)); if (d > 0.0) L = mix(L, g, env); else R = mix(R, g, env); } // chats with a neighbour
  else if (act < 0.52) { L = mix(L, vec4(0.42, 0.06, 1.0, 1.75), env); R = mix(R, vec4(0.5, 0.05, 1.05, 1.7), env); }  // arms folded
  else if (act < 0.64) { R = mix(R, vec4(0.6, 0.02, 0.35, 1.7), env); headPitch += 0.42 * env; }  // reads the phone
  else if (act < 0.72) { R = mix(R, vec4(0.95, 0.25, 0.75, 2.15), env); headPitch -= 0.12 * env; } // drinks
  else if (act < 0.82) { lean += 0.32 * env * (1.0 - f.stand); L = mix(L, vec4(0.72, 0.1, 0.55, 1.05), env * (1.0 - f.stand)); R = mix(R, vec4(0.72, 0.1, 0.55, 1.05), env * (1.0 - f.stand)); } // elbows on knees
  else if (act < 0.9) { float c = sin(uTime * 9.0 + ph); vec4 g = vec4(0.72, 0.18, 0.72 + 0.16 * c, 1.55); L = mix(L, g, env); R = mix(R, g, env); }

  vec2 grip = vec2(0.0, act >= 0.52 && act < 0.72 ? 0.5 * env : 0.0);
  float beat = uTime * (8.5 + 2.5 * s5) + ph, pump = sin(beat);
  bool film = (f.flags & PHONE) != 0, flagged = (f.flags & FLAG) != 0;
  float c = f.cheer * (1.0 - f.gasp);
  vec4 cL, cR; float hop = 0.0;
  if (film) { cL = vec4(1.28, -0.02, 0.32, 0.72); cR = vec4(1.28, -0.02, 0.32, 0.72); }
  else if (s4 < 0.33) { vec4 g = vec4(0.95 + 0.25 * s5, 0.16, 0.78 + 0.2 * pump, 1.5); cL = g; cR = g; }             // claps
  else if (s4 < 0.72) { cL = vec4(2.75 + 0.12 * pump, 0.3 + 0.1 * s5, 0.0, 0.35 + 0.3 * pump); cR = cL; cR.w = 0.35 - 0.3 * pump * (s6 - 0.3); hop = 1.0; } // both arms up
  else if (s4 < 0.88) { cR = vec4(2.55, 0.2, 0.1, 0.85 + 0.75 * pump); cL = L; hop = 0.6; }                            // punches the air
  else { cR = vec4(2.7, 0.35 + 0.35 * sin(uTime * 6.0 + ph), 0.0, 0.25); cL = vec4(0.5, 0.3, 0.9, 1.9); }              // waves
  // fists for those who punch the air, half a hand round a phone, a whole one round a pole
  grip = mix(grip, film ? vec2(0.4) : s4 < 0.33 ? vec2(0.0) : s4 < 0.72 ? vec2(step(s6, 0.45)) : s4 < 0.88 ? vec2(0.0, 1.0) : vec2(0.0), c * (1.0 - f.gasp));
  if (flagged) { cR = vec4(2.45, 0.1 + 0.5 * sin(uTime * 3.4 + ph), 0.0, 0.3); }
  L = mix(L, cL, c); R = mix(R, cR, c);
  if (flagged) { R = mix(vec4(1.15, 0.15, 0.1, 1.25), R, c); grip.y = 1.0; }
  if (f.wave < 0.0) { vec4 up = vec4(2.95, 0.22, 0.0, 0.08); L = mix(L, up, -f.wave); R = mix(R, up, -f.wave); hop = 0.0; }
  else { R = mix(R, vec4(2.6, 0.42 + 0.38 * sin(uTime * 7.0 + ph), 0.0, 0.35), f.wave); headRoll += 0.08 * f.wave; }

  // shock: hands fly to the head, the body recoils
  vec4 g = s5 < 0.55 ? vec4(1.95 + 0.2 * s6, 0.42 + 0.3 * s4, 0.35, 2.25) : s5 < 0.85 ? vec4(1.35, 0.1 + 0.1 * s4, 0.62, 2.3) : vec4(1.0, 0.5, -0.3, 1.0);
  L = mix(L, g, f.gasp); R = mix(R, g, f.gasp);
  lean = mix(lean, -0.17, f.gasp); hop *= 1.0 - f.gasp;
  lean += 0.09 * c * f.stand + 0.012 * breathe;

  // in the rain: umbrella up in the right hand, the others hunch
  if ((f.flags & UMBRELLA) != 0) { R = mix(R, vec4(0.15, 0.12, 0.35, 2.05), f.rain); grip.y = mix(grip.y, 1.0, f.rain); }
  else { lean += 0.1 * f.rain * (1.0 - c); headPitch += 0.16 * f.rain * (1.0 - c); }

  vec3 to = f.look - (f.at + vec3(0.0, 1.45, 0.0));
  float want = atan(to.x, to.z) - f.yaw; want = atan(sin(want), cos(want));
  float track = f.lookW * smoothstep(1.9, 1.4, abs(want)) * (1.0 - 0.6 * env * step(act, 0.64) * (1.0 - f.excite));
  twist = mix(twist, clamp(want, -1.4, 1.4) * 0.35, track);
  headYaw = mix(headYaw, clamp(want, -1.5, 1.5) * 0.65, track);
  headPitch = mix(headPitch, clamp(-atan(to.y, max(length(to.xz), 1.0)), -0.2, 0.5), track);

  Pose P;
  P.scale = f.scale;
  float thigh = 0.5 * (uPiv[5].y + uPiv[7].y) - uPiv[6].y, shin = uPiv[6].y;
  float jump = hop * c * step(0.35, s6) * f.stand;
  float air = max(0.0, sin(beat * 0.5)); float crouch = jump * max(0.0, -sin(beat * 0.5)) * 0.35 + 0.05;
  float sit = mix(1.52, crouch, f.stand);
  float footZ = mix(0.0, 0.3, seated ? 1.0 : 0.0);
  P.pelvis = vec3(0.0, thigh * cos(sit) + shin + jump * air * 0.09, footZ - thigh * sin(sit)) * f.scale;
  float sway = 0.03 * sin(uTime * (0.7 + 0.3 * s5) + ph) * f.stand;
  P.pelvis.x += sway * f.scale;
  float cy = cos(f.yaw), sy = sin(f.yaw);
  P.pelvis = f.at + vec3(P.pelvis.x * cy + P.pelvis.z * sy, P.pelvis.y, -P.pelvis.x * sy + P.pelvis.z * cy);
  P.root = qmul(qy(f.yaw), qz(sway * 0.9));
  P.torso = qmul(qy(twist), qmul(qx(lean), qz(side)));
  P.head = qmul(qy(headYaw), qmul(qx(headPitch - lean * 0.7), qz(headRoll - side * 0.5)));
  P.armL = L; P.armR = R;
  float spread = mix(0.12 + 0.1 * s4, 0.05 + 0.03 * s4, f.stand);
  P.legs = vec4(sit, spread, sit, spread);
  P.knees = vec2(sit); P.feet = vec2(0.0); P.grip = grip;
  return P;
}
`

/** Pedestrians are posed on the CPU (their feet must stay planted), one row of a small texture each. */
export const PED_GLSL = /* glsl */ `
uniform highp sampler2D uPeds;
Pose readPed(float id, out vec4 info, out vec4 cols) {
  int y = int(id + 0.5);
  vec4 a = texelFetch(uPeds, ivec2(0, y), 0);
  Pose P;
  P.pelvis = a.xyz; P.scale = a.w;
  P.root = texelFetch(uPeds, ivec2(1, y), 0);
  P.torso = texelFetch(uPeds, ivec2(2, y), 0);
  P.head = texelFetch(uPeds, ivec2(3, y), 0);
  P.armL = texelFetch(uPeds, ivec2(4, y), 0);
  P.armR = texelFetch(uPeds, ivec2(5, y), 0);
  P.legs = texelFetch(uPeds, ivec2(6, y), 0);
  info = texelFetch(uPeds, ivec2(7, y), 0); // knee L, knee R, flags, seed
  P.knees = info.xy; P.feet = vec2(0.0);
  int held = int(info.z + 0.5);
  P.grip = vec2(0.0, (held & 1) != 0 ? 1.0 : (held & 2) != 0 ? 0.4 : 0.0);
  cols = texelFetch(uPeds, ivec2(8, y), 0);
  return P;
}
/**
 * The CPU solves the legs as if foot and shin were one piece, so it lifts the ankle whenever the shin tips forward, and a person
 * standing still ends up in a half squat. Here the ankle bends: feet lie flat under a leaning shin and the leg straightens to reach
 * the ground, while heel strike and push-off keep the pitch the gait gave them. The ankle stays where it was over the ground.
 */
vec3 flatFoot(float flex, float knee, float l1, float l2) {
  float tip = knee - flex, w = smoothstep(-0.32, -0.14, tip) * (1.0 - smoothstep(0.45, 0.85, tip));
  float up = (tip > 0.0 ? 0.17 : 0.06) * sin(abs(tip)) - 0.075 * (1.0 - cos(tip)); // what rigid feet cost, as in plant() of pose.ts
  float z = l1 * sin(flex) - l2 * sin(tip), y = l1 * cos(flex) + l2 * cos(tip) + up * w, d = clamp(length(vec2(z, y)), 0.12, (l1 + l2) * 0.9985);
  float k = 3.14159265 - acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2.0 * l1 * l2), -1.0, 1.0));
  float f = atan(z, y) + acos(clamp((l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d), -1.0, 1.0));
  return vec3(f, k, tip * (1.0 - w) - (k - f));
}
void settleFeet(inout Pose P) {
  if (dot(P.root.xz, P.root.xz) > 0.06) return; // falling or lying: more than half a radian off upright
  float l1 = 0.5 * (uPiv[5].y + uPiv[7].y) - uPiv[6].y, l2 = uPiv[6].y - 0.075;
  vec3 a = flatFoot(P.legs.x, P.knees.x, l1, l2), b = flatFoot(P.legs.z, P.knees.y, l1, l2);
  P.legs.x = a.x; P.legs.z = b.x; P.knees = vec2(a.y, b.y); P.feet = vec2(a.z, b.z);
}
`
/** Bits of people.json `traits`, uFace.z in the shaders. */
export const TRAITS_GLSL = /* glsl */ `const int WOMAN = 1, JACKET = 2, LONG_HAIR = 4, CAP = 8;`
export const PED_TEXELS = 9
export const PED_UMBRELLA = 1, PED_PHONE = 2, PED_HOOD = 4
