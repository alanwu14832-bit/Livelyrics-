// light.c — how much of the light from every direction reaches each point of a model, worked out once.
//
// The stage turns its lamps round a model while a song plays, so light cannot be painted on. What is
// stored instead is each vertex's *answer* to light from anywhere (precomputed radiance transfer): nine
// numbers (spherical harmonics up to the second order) that hold its soft shadows, the light its
// neighbours throw at it, and the light that comes through a thin petal or a sheet of paper. A tenth and
// an eleventh hold the same for the model's own lamps: a small bright ball (a lantern's flame), or whatever
// shines by itself (a neon tube, a screen), told as points spread over it.
//
// Every vertex looks along the same set of directions, so the result has no noise to paint out: that is
// why this is not Blender's own baker. cc -O3 -march=native -ffast-math -o light light.c -lpthread -lm
//
//   light <in> <out>      (both written and read by kit.py; see `read_all` for the order of the fields)

#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CH 12 // nine harmonics, up to three lamps
typedef struct { float x, y, z; } V3;
static inline V3 sub(V3 a, V3 b) { return (V3){a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V3 add(V3 a, V3 b) { return (V3){a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V3 mulf(V3 a, float k) { return (V3){a.x * k, a.y * k, a.z * k}; }
static inline float dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V3 cross(V3 a, V3 b) { return (V3){a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }

static int32_t H[12];
#define NV H[0]      // vertices (the last ones may belong to no triangle: places the exporter asks about)
#define NT H[1]
#define NF H[2]      // rest frames
#define NL H[3]      // the model's own lamps
#define NDIR H[4]
#define BOUNCES H[5]
#define THREADS H[6]
#define FLOOR H[7]
#define NE H[8]      // points on what shines by itself
static float G[8];   // floor's paint, how far a ray starts from its surface, the model's size; then how much of each lamp's own ball is wanted
static V3 *P, *N;
static float *Rho, *Tau;     // how much of the light a point sends back, and how much it lets through to its other side
static int32_t *Pair, *Frame, *Who, (*Tri)[3], *Kind;
static float (*Frames)[9], (*Lamps)[4];
static int32_t *Air;          // a frame that turns round a leaning axis: its parts are lit as if there were no floor
typedef struct { V3 p, n; float lamp, w, near; } Spark; // where, facing which way, whose light; its power · area / π; area / π
static Spark *Sparks;

// ---------------------------------------------------------------- the tree
typedef struct { float lo[3], hi[3]; int32_t left, count; } Node; // count > 0: a leaf, `left` its first triangle
typedef struct { V3 a, e1, e2; int32_t id, kind; } Face;
static Node *nodes;
static int32_t nnodes;
static Face *faces;
static int32_t *order;
static float (*cent)[3], (*tlo)[3], (*thi)[3];

static void grow(float *lo, float *hi, const float *a, const float *b) {
  for (int k = 0; k < 3; k++) {
    if (a[k] < lo[k]) lo[k] = a[k];
    if (b[k] > hi[k]) hi[k] = b[k];
  }
}
static float area(const float *lo, const float *hi) {
  float d[3] = {hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]};
  return d[0] < 0 ? 0 : d[0] * d[1] + d[1] * d[2] + d[2] * d[0];
}
static void build(int32_t at, int32_t first, int32_t count) {
  Node *n = &nodes[at];
  float clo[3] = {1e30f, 1e30f, 1e30f}, chi[3] = {-1e30f, -1e30f, -1e30f};
  for (int k = 0; k < 3; k++) { n->lo[k] = 1e30f; n->hi[k] = -1e30f; }
  for (int32_t i = first; i < first + count; i++) {
    grow(n->lo, n->hi, tlo[order[i]], thi[order[i]]);
    grow(clo, chi, cent[order[i]], cent[order[i]]);
  }
  n->left = first;
  n->count = count;
  if (count <= 3) return;
  enum { B = 16 };
  int axis = -1, cut = 0;
  float best = area(n->lo, n->hi) * count;
  for (int k = 0; k < 3; k++) {
    float w = chi[k] - clo[k];
    if (w < 1e-7f) continue;
    float lo[B][3], hi[B][3];
    int32_t c[B] = {0};
    for (int b = 0; b < B; b++) for (int q = 0; q < 3; q++) { lo[b][q] = 1e30f; hi[b][q] = -1e30f; }
    for (int32_t i = first; i < first + count; i++) {
      int b = (int)((cent[order[i]][k] - clo[k]) / w * (B - 0.001f));
      c[b]++;
      grow(lo[b], hi[b], tlo[order[i]], thi[order[i]]);
    }
    float ra[B], llo[3] = {1e30f, 1e30f, 1e30f}, lhi[3] = {-1e30f, -1e30f, -1e30f};
    int32_t rc[B], sum = 0;
    for (int b = B - 1; b > 0; b--) {
      grow(llo, lhi, lo[b], hi[b]);
      sum += c[b];
      ra[b] = area(llo, lhi);
      rc[b] = sum;
    }
    for (int q = 0; q < 3; q++) { llo[q] = 1e30f; lhi[q] = -1e30f; }
    sum = 0;
    for (int b = 0; b + 1 < B; b++) {
      grow(llo, lhi, lo[b], hi[b]);
      sum += c[b];
      if (!sum || !rc[b + 1]) continue;
      float cost = area(llo, lhi) * sum + ra[b + 1] * rc[b + 1] + 0.6f * area(n->lo, n->hi);
      if (cost < best) { best = cost; axis = k; cut = b; }
    }
  }
  if (axis < 0) {
    if (count <= 12) return;
    axis = 0; // all in one place: any split will do
    cut = -1;
  }
  int32_t i = first, j = first + count - 1;
  if (cut >= 0) {
    float w = chi[axis] - clo[axis];
    while (i <= j) {
      int b = (int)((cent[order[i]][axis] - clo[axis]) / w * (B - 0.001f));
      if (b <= cut) i++;
      else { int32_t t = order[i]; order[i] = order[j]; order[j--] = t; }
    }
  } else i = first + count / 2;
  int32_t l = nnodes;
  nnodes += 2;
  n->left = l;
  n->count = 0;
  build(l, first, i - first);
  build(l + 1, i, first + count - i);
}

typedef struct { float t, u, v; int32_t face; } Hit;
/** The nearest face along a ray (any = the first one found will do). `mask`: whose faces count. */
static int trace(V3 o, V3 d, float far, int mask, int any, Hit *h) {
  float inv[3] = {1.0f / (fabsf(d.x) > 1e-9f ? d.x : 1e-9f), 1.0f / (fabsf(d.y) > 1e-9f ? d.y : 1e-9f), 1.0f / (fabsf(d.z) > 1e-9f ? d.z : 1e-9f)};
  float org[3] = {o.x, o.y, o.z};
  int32_t stack[96], sp = 0;
  h->t = far;
  h->face = -1;
  stack[sp++] = 0;
  while (sp) {
    Node *n = &nodes[stack[--sp]];
    float t0 = 0, t1 = h->t;
    for (int k = 0; k < 3; k++) {
      float a = (n->lo[k] - org[k]) * inv[k], b = (n->hi[k] - org[k]) * inv[k];
      float mn = a < b ? a : b, mx = a < b ? b : a;
      t0 = mn > t0 ? mn : t0;
      t1 = mx < t1 ? mx : t1;
    }
    if (t0 > t1 * 1.0000004f) continue;
    if (n->count) {
      for (int32_t i = n->left; i < n->left + n->count; i++) {
        Face *f = &faces[i];
        if (!(f->kind & mask)) continue;
        V3 p = cross(d, f->e2);
        float det = dot(f->e1, p);
        if (fabsf(det) < 1e-14f) continue;
        float id = 1.0f / det;
        V3 s = sub(o, f->a);
        float u = dot(s, p) * id;
        if (u < 0 || u > 1) continue;
        V3 q = cross(s, f->e1);
        float v = dot(d, q) * id;
        if (v < 0 || u + v > 1) continue;
        float t = dot(f->e2, q) * id;
        if (t > 1e-6f && t < h->t) {
          h->t = t; h->u = u; h->v = v; h->face = i;
          if (any) return 1;
        }
      }
    } else {
      // the nearer child last, so that it is looked at first
      Node *a = &nodes[n->left];
      float ca = 0, cb = 0;
      float dv[3] = {d.x, d.y, d.z};
      for (int k = 0; k < 3; k++) {
        ca += (a[0].lo[k] + a[0].hi[k]) * dv[k];
        cb += (a[1].lo[k] + a[1].hi[k]) * dv[k];
      }
      if (ca < cb) { stack[sp++] = n->left + 1; stack[sp++] = n->left; }
      else { stack[sp++] = n->left; stack[sp++] = n->left + 1; }
    }
  }
  return h->face >= 0;
}

// ---------------------------------------------------------------- the harmonics (each averages 1 over the sphere when squared)
static void basis(V3 d, float *b) {
  b[0] = 1;
  b[1] = 1.7320508f * d.x;
  b[2] = 1.7320508f * d.y;
  b[3] = 1.7320508f * d.z;
  b[4] = 3.8729833f * d.x * d.y;
  b[5] = 3.8729833f * d.y * d.z;
  b[6] = 1.1180340f * (3 * d.y * d.y - 1);
  b[7] = 3.8729833f * d.x * d.z;
  b[8] = 1.9364917f * (d.x * d.x - d.z * d.z);
}

static V3 *dirs;
static float (*bas)[9];
typedef struct { int32_t face; uint16_t u, v; float w; } Bounce;
static Bounce **hits;
static int32_t *nhits;
static float (*direct)[CH], (*now)[CH], (*next)[CH], *weight;
static uint8_t *inside;
static float ground[CH];

static int32_t cursor;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static int take(int32_t *a, int32_t *b) {
  pthread_mutex_lock(&lock);
  *a = cursor;
  *b = cursor + 128 < NV ? cursor + 128 : NV;
  cursor = *b;
  pthread_mutex_unlock(&lock);
  return *a < *b;
}

static void *look(void *arg) {
  (void)arg;
  int32_t a, b;
  Bounce *buf = malloc(sizeof(Bounce) * NDIR);
  while (take(&a, &b))
    for (int32_t v = a; v < b; v++) {
      V3 n = N[v], o = add(P[v], mulf(n, G[1]));
      int mask = Who[v] == 2 ? 3 : 1;
      float sum = 0, back = 0, acc[CH] = {0};
      int32_t m = 0;
      for (int k = 0; k < NDIR; k++) {
        float c = dot(n, dirs[k]);
        if (c <= 0.004f) continue;
        sum += c;
        Hit h;
        float far = 1e9f;
        int floor = FLOOR && !Air[Frame[v]] && dirs[k].y < -1e-4f;
        if (floor) far = (o.y > 0 ? o.y : 0) / -dirs[k].y;
        if (nnodes && trace(o, dirs[k], far, mask, 0, &h)) {
          Face *f = &faces[h.face];
          if (dot(cross(f->e1, f->e2), dirs[k]) > 0) { back += c; continue; }
          buf[m++] = (Bounce){f->id, (uint16_t)(h.u * 65535), (uint16_t)(h.v * 65535), c};
        } else if (floor) {
          for (int j = 0; j < 9; j++) acc[j] += c * ground[j];
        } else
          for (int j = 0; j < 9; j++) acc[j] += c * bas[k][j];
      }
      weight[v] = sum > 0 ? 1 / sum : 0;
      inside[v] = sum <= 0 || back > sum * 0.3f;
      for (int j = 0; j < 9; j++) acc[j] *= weight[v];
      // the model's own lamps: small spheres
      for (int l = 0; l < NL; l++) {
        if (G[3 + l] <= 0) continue;
        enum { S = 24 };
        float got = 0;
        for (int s = 0; s < S; s++) {
          float y = 1 - (2 * (s + 0.5f)) / S, r = sqrtf(1 - y * y), ang = s * 2.3999632f;
          V3 q = {Lamps[l][0] + Lamps[l][3] * r * cosf(ang), Lamps[l][1] + Lamps[l][3] * y, Lamps[l][2] + Lamps[l][3] * r * sinf(ang)};
          V3 d = sub(q, o);
          float d2 = dot(d, d), len = sqrtf(d2);
          d = mulf(d, 1 / fmaxf(len, 1e-6f));
          float c = dot(n, d);
          if (c <= 0) continue;
          Hit h;
          if (nnodes && trace(o, d, len - G[1], mask, 1, &h)) continue;
          got += c * 0.16f / (0.02f + 1.6f * d2 / (G[2] * G[2]));
        }
        acc[9 + l] = got / S * G[3 + l];
      }
      // …and what shines by itself (its nearest point is a small disc, not a point: nothing blows up beside it)
      for (int s = 0; s < NE; s++) {
        Spark *e = &Sparks[s];
        V3 d = sub(e->p, o);
        float c = dot(n, d), c2 = -dot(e->n, d);
        if (c <= 0 || c2 <= 0) continue;
        float d2 = dot(d, d), got = e->w * c * c2 / (d2 * (d2 + e->near) + 1e-12f);
        if (got < 2e-5f) continue;
        float len = sqrtf(d2);
        Hit h;
        if (nnodes && trace(o, mulf(d, 1 / fmaxf(len, 1e-6f)), len - G[1], mask, 1, &h)) continue;
        acc[9 + (int)e->lamp] += got;
      }
      memcpy(direct[v], acc, sizeof acc);
      hits[v] = malloc(sizeof(Bounce) * (m ? m : 1));
      memcpy(hits[v], buf, sizeof(Bounce) * m);
      nhits[v] = m;
    }
  free(buf);
  return 0;
}

static void *gather(void *arg) {
  (void)arg;
  int32_t a, b;
  while (take(&a, &b))
    for (int32_t v = a; v < b; v++) {
      float acc[CH] = {0};
      for (int32_t i = 0; i < nhits[v]; i++) {
        Bounce *h = &hits[v][i];
        float u = h->u / 65535.0f, w = h->v / 65535.0f, s[3] = {1 - u - w, u, w};
        for (int k = 0; k < 3; k++) {
          int32_t q = Tri[h->face][k];
          float r = s[k] * h->w * Rho[q];
          for (int j = 0; j < CH; j++) acc[j] += r * now[q][j];
          if (Pair[q] >= 0 && Tau[q] > 0) {
            float t = s[k] * h->w * Tau[q];
            for (int j = 0; j < CH; j++) acc[j] += t * now[Pair[q]][j];
          }
        }
      }
      for (int j = 0; j < CH; j++) next[v][j] = direct[v][j] + acc[j] * weight[v];
    }
  return 0;
}

static void all(void *(*work)(void *)) {
  pthread_t t[64];
  int n = THREADS < 1 ? 1 : THREADS > 64 ? 64 : THREADS;
  cursor = 0;
  for (int i = 0; i < n; i++) pthread_create(&t[i], 0, work, 0);
  for (int i = 0; i < n; i++) pthread_join(t[i], 0);
}

/** What stands inside another part sees only its inside: it takes the light of its neighbours outside, so no dark stain creeps out of the seam. */
static void mend(void) {
  float (*sum)[CH] = calloc(NV, sizeof *sum);
  int32_t *cnt = calloc(NV, sizeof *cnt);
  for (int round = 0; round < 24; round++) {
    int left = 0;
    memset(sum, 0, sizeof(*sum) * NV);
    memset(cnt, 0, sizeof(*cnt) * NV);
    for (int32_t t = 0; t < NT; t++)
      for (int k = 0; k < 3; k++) {
        int32_t a = Tri[t][k], b = Tri[t][(k + 1) % 3];
        for (int s = 0; s < 2; s++) {
          if (inside[a] && !inside[b]) {
            for (int j = 0; j < CH; j++) sum[a][j] += now[b][j];
            cnt[a]++;
          }
          int32_t q = a; a = b; b = q;
        }
      }
    for (int32_t v = 0; v < NV; v++)
      if (inside[v] && cnt[v]) {
        for (int j = 0; j < CH; j++) now[v][j] = sum[v][j] / cnt[v];
        inside[v] = 0;
        left++;
      }
    if (!left) break;
  }
  free(sum);
  free(cnt);
}

static void *some(FILE *f, size_t size, size_t n) {
  void *p = malloc(size * n + 16);
  if (n && fread(p, size, n, f) != n) { fprintf(stderr, "light: the input is too short\n"); exit(2); }
  return p;
}
static void read_all(const char *path) {
  FILE *f = fopen(path, "rb");
  if (!f || fread(H, 4, 12, f) != 12 || fread(G, 4, 8, f) != 8) { fprintf(stderr, "light: cannot read %s\n", path); exit(2); }
  P = some(f, 12, NV);
  N = some(f, 12, NV);
  Rho = some(f, 4, NV);
  Tau = some(f, 4, NV);
  Pair = some(f, 4, NV);
  Frame = some(f, 4, NV);
  Who = some(f, 4, NV);
  Tri = some(f, 12, NT);
  Kind = some(f, 4, NT);
  Frames = some(f, 36, NF);
  Air = some(f, 4, NF);
  Lamps = some(f, 16, NL);
  Sparks = some(f, 36, NE);
  fclose(f);
}

int main(int argc, char **argv) {
  if (argc < 3) return 1;
  read_all(argv[1]);
  // the tree over what stands in light's way (glass and flames do not)
  int32_t m = 0;
  order = malloc(4 * (NT + 1));
  cent = malloc(12 * (NT + 1));
  tlo = malloc(12 * (NT + 1));
  thi = malloc(12 * (NT + 1));
  for (int32_t t = 0; t < NT; t++) {
    if (!Kind[t]) continue;
    for (int k = 0; k < 3; k++) { tlo[t][k] = 1e30f; thi[t][k] = -1e30f; }
    for (int q = 0; q < 3; q++) {
      float p[3] = {P[Tri[t][q]].x, P[Tri[t][q]].y, P[Tri[t][q]].z};
      grow(tlo[t], thi[t], p, p);
    }
    for (int k = 0; k < 3; k++) cent[t][k] = (tlo[t][k] + thi[t][k]) / 2;
    order[m++] = t;
  }
  nodes = malloc(sizeof(Node) * (2 * m + 2));
  if (m) {
    nnodes = 1;
    build(0, 0, m);
    faces = malloc(sizeof(Face) * m);
    for (int32_t i = 0; i < m; i++) {
      int32_t t = order[i];
      V3 a = P[Tri[t][0]];
      faces[i] = (Face){a, sub(P[Tri[t][1]], a), sub(P[Tri[t][2]], a), t, Kind[t]};
    }
  }
  dirs = malloc(sizeof(V3) * NDIR);
  bas = malloc(sizeof(*bas) * NDIR);
  for (int k = 0; k < NDIR; k++) {
    float y = 1 - (2 * (k + 0.5f)) / NDIR, r = sqrtf(1 - y * y), a = k * 2.39996323f;
    dirs[k] = (V3){cosf(a) * r, y, sinf(a) * r};
    basis(dirs[k], bas[k]);
  }
  // the floor: open to everything above it
  float up[9];
  basis((V3){0, 1, 0}, up);
  for (int j = 0; j < 9; j++) ground[j] = G[0] * up[j] * (j == 0 ? 1 : j < 4 ? 2.0f / 3 : 0.25f);
  hits = calloc(NV, sizeof *hits);
  nhits = calloc(NV, 4);
  direct = calloc(NV, sizeof *direct);
  now = calloc(NV, sizeof *now);
  next = calloc(NV, sizeof *next);
  weight = calloc(NV, 4);
  inside = calloc(NV, 1);
  all(look);
  memcpy(now, direct, sizeof(*now) * NV);
  uint8_t *was = malloc(NV + 1);
  memcpy(was, inside, NV);
  mend();
  for (int b = 0; b < BOUNCES; b++) {
    all(gather);
    float (*t)[CH] = now;
    now = next;
    next = t;
    memcpy(inside, was, NV);
    mend();
  }
  // what leaves a point toward the eye: what it sends back and what comes through it
  for (int32_t v = 0; v < NV; v++) {
    float whole = Rho[v] + Tau[v], r = whole > 0 ? Rho[v] / whole : 1, t = 1 - r;
    for (int j = 0; j < CH; j++) next[v][j] = r * now[v][j] + (Pair[v] >= 0 ? t * now[Pair[v]][j] : t * now[v][j]);
  }
  // …told in the frame of the part it sits on, which turns while the song plays
  float (*turn)[81] = calloc(NF, sizeof *turn);
  enum { Q = 2048 };
  for (int f = 0; f < NF; f++)
    for (int k = 0; k < Q; k++) {
      float y = 1 - (2 * (k + 0.5f)) / Q, r = sqrtf(1 - y * y), a = k * 2.39996323f, w[9], o[9];
      V3 d = {cosf(a) * r, y, sinf(a) * r};
      float *R = Frames[f];
      basis(d, w);
      basis((V3){R[0] * d.x + R[1] * d.y + R[2] * d.z, R[3] * d.x + R[4] * d.y + R[5] * d.z, R[6] * d.x + R[7] * d.y + R[8] * d.z}, o);
      for (int i = 0; i < 9; i++) for (int j = 0; j < 9; j++) turn[f][i * 9 + j] += o[i] * w[j] / Q;
    }
  for (int32_t v = 0; v < NV; v++) {
    float *T = turn[Frame[v]];
    memcpy(now[v], next[v], sizeof(*now));
    for (int i = 0; i < 9; i++) {
      float s = 0;
      for (int j = 0; j < 9; j++) s += T[i * 9 + j] * next[v][j];
      now[v][i] = s;
    }
  }
  FILE *o = fopen(argv[2], "wb");
  if (!o) return 2;
  fwrite(now, sizeof(*now), NV, o);
  fwrite(was, 1, NV, o);
  fclose(o);
  return 0;
}
