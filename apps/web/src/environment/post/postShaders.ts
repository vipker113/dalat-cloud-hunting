/** Full-screen shaders of the post-processing chain, in the order PostPipeline runs them */

export const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }
`;

/**
 * Blends this frame's few-step cloud raymarch into the previous result, so clouds look as if they were marched
 * with many more steps. History is re-projected with the camera and clamped to what the current frame can explain,
 * which removes ghosting when the camera turns quickly.
 */
export const CLOUD_TEMPORAL_FRAG = /* glsl */ `
  uniform sampler2D tCurrent;
  uniform sampler2D tHistory;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform mat4 uInvProjection;
  uniform mat4 uCamWorldMatrix;
  uniform mat4 uPrevViewProjection;
  uniform vec3 uCamPos;
  uniform float uCloudTopY;
  uniform float uBlend;
  varying vec2 vUv;

  void main() {
    vec4 current = texture2D(tCurrent, vUv);
    vec4 mean = current;
    vec4 squares = current * current;
    for (int i = 0; i < 8; i++) {
      int k = i < 4 ? i : i + 1;
      vec2 o = vec2(float(k % 3) - 1.0, float(k / 3) - 1.0);
      vec4 s = texture2D(tCurrent, vUv + o * uTexel);
      mean += s;
      squares += s * s;
    }
    mean /= 9.0;
    vec4 deviation = sqrt(max(squares / 9.0 - mean * mean, vec4(0.0)));

    // Cloud point this pixel mostly shows: a little below the cloud roof, or nearer when solid ground is in the way
    vec4 viewFar = uInvProjection * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 rayDir = normalize(mat3(uCamWorldMatrix) * (viewFar.xyz / viewFar.w));
    float roofY = uCloudTopY + 8.0;
    float dist = rayDir.y < -0.002 && uCamPos.y > roofY ? (roofY - uCamPos.y) / rayDir.y : 90.0;
    float rawDepth = texture2D(tDepth, vUv).x;
    if (rawDepth < 0.99992) {
      vec4 viewHit = uInvProjection * vec4(vUv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      dist = min(dist, length(viewHit.xyz / viewHit.w));
    }
    vec4 prevClip = uPrevViewProjection * vec4(uCamPos + rayDir * min(dist, 2400.0), 1.0);
    vec2 prevUv = prevClip.xy / max(prevClip.w, 1e-5) * 0.5 + 0.5;
    bool onScreen = prevClip.w > 0.0 && all(greaterThan(prevUv, vec2(0.0))) && all(lessThan(prevUv, vec2(1.0)));

    vec4 history = clamp(texture2D(tHistory, prevUv), mean - deviation * 1.4 - 0.004, mean + deviation * 1.4 + 0.004);
    gl_FragColor = mix(history, current, onScreen ? uBlend : 1.0);
  }
`;

export const ATMOSPHERE_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tDepth;
  uniform sampler2D tCloud;
  uniform vec2 uResolution;
  uniform vec2 uCloudResolution;
  uniform float uCameraNear;
  uniform float uCameraFar;
  uniform mat4 uInvProjection;
  uniform mat4 uProjection;

  uniform float uAoStrength;
  uniform vec2 uSunScreenUv;
  uniform vec3 uSunColor;
  uniform float uGodRayWeight;

  uniform float uDofAmount;
  uniform float uDofFocusDist;
  uniform float uTime;

  varying vec2 vUv;

  float ign(vec2 p) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(dot(p, magic.xy)));
  }

  float readLinearEyeDepth(vec2 uv) {
    float z = texture2D(tDepth, uv).x;
    float ndcZ = z * 2.0 - 1.0;
    return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - ndcZ * (uCameraFar - uCameraNear));
  }

  vec3 reconstructViewPos(vec2 uv, float rawDepth) {
    vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
    vec4 view = uInvProjection * clip;
    return view.xyz / max(view.w, 1e-6);
  }

  void main() {
    vec4 baseSample = texture2D(tDiffuse, vUv);
    vec3 hdrColor = baseSample.rgb;
    float rawDepth = texture2D(tDepth, vUv).x;
    float centerDepth = readLinearEyeDepth(vUv);
    vec2 texel = 1.0 / uResolution;

    // 1. Center-Reticle Autofocus Optical Bokeh Depth-of-Field (Photo Mode 50mm / 85mm lenses!)
    if (uDofAmount > 0.005) {
      float centerReticleDepth = readLinearEyeDepth(vec2(0.5, 0.5));
      float focusDist = (centerReticleDepth < 420.0) ? clamp(centerReticleDepth, 2.0, 260.0) : uDofFocusDist;
      float focalSpan = max(7.0, focusDist * 0.65);
      float coc = clamp(abs(centerDepth - focusDist) / focalSpan, 0.0, 1.0);
      float blurRadius = coc * uDofAmount * 7.2;
      if (blurRadius > 0.35) {
        vec3 acc = hdrColor;
        float wSum = 1.0;
        float rotBase = ign(gl_FragCoord.xy) * 6.2831853;
        // 12-tap Golden-Angle Vogel disc kernel
        for (int i = 0; i < 12; i++) {
          float fi = float(i) + 0.5;
          float r = sqrt(fi / 12.0) * blurRadius;
          float theta = fi * 2.3999632 + rotBase;
          vec2 sUv = clamp(vUv + vec2(cos(theta), sin(theta)) * texel * r, vec2(0.001), vec2(0.999));
          float sDepth = readLinearEyeDepth(sUv);
          float sCoc = clamp(abs(sDepth - focusDist) / focalSpan, 0.0, 1.0);
          // Prevent sharp foreground silhouettes from bleeding onto blurred background
          float w = (sDepth >= centerDepth - 0.35) ? 1.0 : smoothstep(0.0, 0.35, sCoc);
          acc += texture2D(tDiffuse, sUv).rgb * w;
          wSum += w;
        }
        hdrColor = acc / wSum;
      }
    }

    // 2. Dual-Scale 6-Tap Analytical Depth-Valley Contact Ambient Occlusion (micro crevices + architectural corners!)
    if (uAoStrength > 0.005 && rawDepth < 0.9996 && centerDepth < 95.0) {
      float projScale = uProjection[1][1] * uResolution.y * 0.5 / max(1.1, centerDepth);
      float microRadPx = clamp(0.18 * projScale, 1.4, 7.5);
      float macroRadPx = clamp(0.62 * projScale, 2.5, 19.0);
      float jitter = ign(gl_FragCoord.xy);
      float microOcc = 0.0;
      float macroOcc = 0.0;

      for (int i = 0; i < 6; i++) {
        float fi = (float(i) + jitter) / 6.0;
        float ang = float(i) * 2.3999632 + jitter * 6.2831853;
        vec2 dir2 = vec2(cos(ang), sin(ang)) * texel;
        bool isMicro = (i < 3);
        float rad = isMicro ? mix(0.45, 1.0, float(i) * 0.5) * microRadPx : mix(0.45, 1.0, float(i - 3) * 0.5) * macroRadPx;
        vec2 offset = dir2 * rad;
        float dA = readLinearEyeDepth(clamp(vUv + offset, vec2(0.001), vec2(0.999)));
        float dB = readLinearEyeDepth(clamp(vUv - offset, vec2(0.001), vec2(0.999)));
        float valley = centerDepth - 0.5 * (dA + dB);
        float span = abs(dA - dB);
        if (isMicro) {
          if (valley > 0.008 && valley < 0.48 && span < 0.65) {
            microOcc += smoothstep(0.008, 0.14, valley) * (1.0 - smoothstep(0.24, 0.48, valley));
          }
        } else {
          if (valley > 0.02 && valley < 1.55 && span < 1.85) {
            macroOcc += smoothstep(0.02, 0.42, valley) * (1.0 - smoothstep(0.70, 1.55, valley));
          }
        }
      }

      float totalOcc = (microOcc / 3.0) * 0.58 + (macroOcc / 3.0) * 0.48;
      float distFade = 1.0 - smoothstep(42.0, 92.0, centerDepth);
      float luma = dot(hdrColor, vec3(0.2126, 0.7152, 0.0722));
      float emissiveGuard = 1.0 - smoothstep(1.05, 2.4, luma);
      float ao = clamp(1.0 - totalOcc * uAoStrength * 1.58 * distFade * emissiveGuard, 0.50, 1.0);
      vec3 aoTint = mix(vec3(0.72, 0.77, 0.88) * ao, vec3(1.0), ao);
      hdrColor *= aoTint;
    }

    // 3. Cloud sea: joint bilateral upsample from the four nearest low-resolution texels, so cloud never leaks
    // around the character or railings
    vec2 cloudPos = vUv * uCloudResolution - 0.5;
    vec2 cloudBase = floor(cloudPos);
    vec2 cloudFrac = cloudPos - cloudBase;
    vec4 cloud = vec4(0.0);
    float cloudWeight = 0.0;
    float depthTol = max(0.6, centerDepth * 0.06);
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(float(i & 1), float(i >> 1));
      vec2 sUv = clamp((cloudBase + o + 0.5) / uCloudResolution, vec2(0.0), vec2(1.0));
      vec2 bi = mix(1.0 - cloudFrac, cloudFrac, o);
      float w = bi.x * bi.y * (exp(-abs(readLinearEyeDepth(sUv) - centerDepth) / depthTol) + 1e-4);
      cloud += texture2D(tCloud, sUv) * w;
      cloudWeight += w;
    }
    cloud /= max(cloudWeight, 1e-7);
    if (cloud.a > 0.002) {
      float hdrPeak = max(hdrColor.r, max(hdrColor.g, hdrColor.b));
      float nearEmissiveMask = rawDepth < 0.99992 ? (1.0 - smoothstep(16.0, 44.0, centerDepth)) : 0.0;
      float hdrGlowGuard = 1.0 - smoothstep(1.12, 2.45, hdrPeak) * 0.86 * nearEmissiveMask;
      hdrColor = hdrColor * (1.0 - cloud.a * hdrGlowGuard) + cloud.rgb * hdrGlowGuard;
    }

    // 4. Sunrise god rays (8-tap, screen space). Light scatters along the whole view ray, so near objects get little
    if (uGodRayWeight > 0.004) {
      vec2 deltaUv = (vUv - uSunScreenUv);
      float sunDist = length(deltaUv * vec2(uResolution.x / max(1.0, uResolution.y), 1.0));
      float radialFalloff = exp(-sunDist * 2.35);
      if (radialFalloff > 0.012) {
        vec2 marchStep = deltaUv * (0.80 / 8.0);
        vec2 curUv = vUv - marchStep * ign(gl_FragCoord.xy + fract(uTime * 0.13));
        float shaftAcc = 0.0;
        float decay = 1.0;
        for (int s = 0; s < 8; s++) {
          curUv -= marchStep;
          if (curUv.x < 0.0 || curUv.x > 1.0 || curUv.y < 0.0 || curUv.y > 1.0) break;
          float d = texture2D(tDepth, curUv).x;
          float skyOpen = smoothstep(0.99945, 0.99990, d);
          shaftAcc += skyOpen * decay;
          decay *= 0.91;
        }
        float shaft = (shaftAcc / 8.0) * radialFalloff * uGodRayWeight;
        float airDepth = mix(0.05, 1.0, smoothstep(5.0, 110.0, centerDepth));
        hdrColor += uSunColor * shaft * airDepth * 0.34;
      }
    }

    gl_FragColor = vec4(max(hdrColor, vec3(0.0)), 1.0);
    // Foreground particles are drawn on top of this image and still need the scene depth
    gl_FragDepth = rawDepth;
  }
`;

/** Bright parts of the image at quarter size */
export const BLOOM_PREFILTER_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uTexel;
  uniform float uThreshold;
  varying vec2 vUv;

  void main() {
    vec3 sum = vec3(0.0);
    float weight = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(float(i & 1), float(i >> 1)) * 2.0 - 1.0;
      vec3 c = min(texture2D(tInput, vUv + o * uTexel).rgb, vec3(24.0));
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= smoothstep(uThreshold - 0.04, uThreshold + 0.12, l);
      // Weigh down lone very bright pixels, which would otherwise flicker
      float w = 1.0 / (1.0 + l);
      sum += c * w;
      weight += w;
    }
    gl_FragColor = vec4(sum / weight, 1.0);
  }
`;

/** Dual-filter blur: five taps on the way down, eight on the way up */
export const BLOOM_DOWN_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uTexel;
  varying vec2 vUv;

  void main() {
    vec3 sum = texture2D(tInput, vUv).rgb * 4.0;
    sum += texture2D(tInput, vUv - uTexel).rgb;
    sum += texture2D(tInput, vUv + uTexel).rgb;
    sum += texture2D(tInput, vUv + vec2(uTexel.x, -uTexel.y)).rgb;
    sum += texture2D(tInput, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
    gl_FragColor = vec4(sum / 8.0, 1.0);
  }
`;

export const BLOOM_UP_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform sampler2D tLevel;
  uniform vec2 uTexel;
  uniform float uLevelWeight;
  uniform float uInputWeight;
  varying vec2 vUv;

  void main() {
    vec2 h = uTexel * 0.5;
    vec3 sum = texture2D(tInput, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
    sum += texture2D(tInput, vUv + vec2(h.x * 2.0, 0.0)).rgb;
    sum += texture2D(tInput, vUv + vec2(0.0, h.y * 2.0)).rgb;
    sum += texture2D(tInput, vUv + vec2(0.0, -h.y * 2.0)).rgb;
    sum += texture2D(tInput, vUv + vec2(-h.x, h.y)).rgb * 2.0;
    sum += texture2D(tInput, vUv + h).rgb * 2.0;
    sum += texture2D(tInput, vUv + vec2(h.x, -h.y)).rgb * 2.0;
    sum += texture2D(tInput, vUv - h).rgb * 2.0;
    gl_FragColor = vec4(sum / 12.0 * uInputWeight + texture2D(tLevel, vUv).rgb * uLevelWeight, 1.0);
  }
`;

/** Edge smoothing, bloom, color grade, tone mapping and film grain in one pass straight to the canvas */
export const FINAL_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform sampler2D tBloom;
  uniform vec2 uTexel;
  uniform float uBloomStrength;
  uniform float uWarmGrade;
  uniform float uTime;
  varying vec2 vUv;

  // Edges are judged and averaged in a display-like range; averaging raw HDR would leave bright edges jagged
  vec3 compress(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
  vec3 expand(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
  float luma(vec3 c) { return sqrt(dot(c, vec3(0.299, 0.587, 0.114))); }
  vec3 tap(vec2 uv) { return compress(texture2D(tInput, uv).rgb); }

  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    vec3 center = tap(vUv);
    float lM = luma(center);
    float lNW = luma(tap(vUv + vec2(-uTexel.x, uTexel.y)));
    float lNE = luma(tap(vUv + uTexel));
    float lSW = luma(tap(vUv - uTexel));
    float lSE = luma(tap(vUv + vec2(uTexel.x, -uTexel.y)));
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));

    vec3 color = center;
    if (lMax - lMin > max(0.035, lMax * 0.09)) {
      vec2 dir = vec2(lSW + lSE - lNW - lNE, lNE + lSE - lNW - lSW);
      float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
      dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uTexel;
      vec3 nearPair = 0.5 * (tap(vUv - dir * 0.1666667) + tap(vUv + dir * 0.1666667));
      vec3 widePair = nearPair * 0.5 + 0.25 * (tap(vUv - dir * 0.5) + tap(vUv + dir * 0.5));
      float lWide = luma(widePair);
      color = lWide < lMin || lWide > lMax ? nearPair : widePair;
    }
    color = expand(color);
    color += texture2D(tBloom, vUv).rgb * uBloomStrength;

    // Warm golden highlights, misty blue-pine shadows, gentle vignette
    float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 highlightTint = mix(vec3(1.0), vec3(1.045, 1.008, 0.965), uWarmGrade);
    color *= mix(vec3(0.96, 0.985, 1.035), highlightTint, smoothstep(0.06, 0.85, lum));
    vec2 centered = vUv - 0.5;
    color *= 1.0 - dot(centered, centered) * 0.24;

    gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Fine grain hides color banding in sky and fog
    gl_FragColor.rgb += (ign(gl_FragCoord.xy + fract(uTime * 7.13) * 100.0) - 0.5) * 0.009;
  }
`;
