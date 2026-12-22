import { ShaderChunk } from 'three';

const LOOP_START = '#pragma unroll_loop_start';
const LOOP_END = '#pragma unroll_loop_end';

/**
 * three.js writes the full lighting calculation out once per lantern and runs all of them on every pixel. Together
 * with sun, shadow and sky reflections that made the shader too big for the GPU to run efficiently (café: +3 ms). As
 * a loop over matte light only, skipping lanterns out of reach, it fits again. Lanterns here never cast shadows.
 */
export function loopPointLights(chunk: string): string {
  const section = chunk.indexOf('PointLight pointLight;');
  const start = chunk.indexOf(LOOP_START, section);
  const end = chunk.indexOf(LOOP_END, start);
  if (section < 0 || start < 0 || end < 0) return chunk;
  return `${chunk.slice(0, start)}
	vec3 lampIrradiance = vec3( 0.0 );
	for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {
		pointLight = pointLights[ i ];
		vec3 toLamp = pointLight.position - geometryPosition;
		if ( dot( toLamp, toLamp ) < pointLight.distance * pointLight.distance && pointLight.color.r > 0.001 ) {
			getPointLightInfo( pointLight, geometryPosition, directLight );
			lampIrradiance += directLight.color * saturate( dot( geometryNormal, directLight.direction ) );
		}
	}
	#ifdef STANDARD
		reflectedLight.directDiffuse += lampIrradiance * BRDF_Lambert( material.diffuseContribution );
	#else
		reflectedLight.directDiffuse += lampIrradiance * BRDF_Lambert( material.diffuseColor );
	#endif
${chunk.slice(end + LOOP_END.length)}`;
}

ShaderChunk.lights_fragment_begin = loopPointLights(ShaderChunk.lights_fragment_begin);

/**
 * Looks up one of the two sun shadow maps per pixel instead of both. Where they meet, pixels switch from one to the
 * other in a fine random pattern, which hides the border. The far map has larger pixels, so it needs a larger offset
 * against surfaces shadowing themselves.
 */
export function singleSunShadowLookup(chunk: string): string {
  const start = chunk.indexOf('vec4 shadowWorldPosition = vec4( vSunShadowWorldPosition.xyz');
  const end = chunk.indexOf('return shadow;', start);
  if (start < 0 || end < 0) return chunk;
  return `${chunk.slice(0, start)}
			float viewDepth = vSunShadowWorldPosition.w;
			int first = shadowIndex * SUN_LIGHT_CASCADES;
			vec4 nearRange = sunShadowCascade[ first ];
			vec4 farRange = sunShadowCascade[ first + 1 ];
			if ( viewDepth >= farRange.y ) return 1.0;

			float dither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			bool useFar = viewDepth > mix( nearRange.z, nearRange.y, dither );
			float offset = sunLightShadow.shadowNormalBias * ( useFar ? 6.0 : 1.0 );
			mat4 toShadowMap = useFar ? sunShadowMatrix[ first + 1 ] : sunShadowMatrix[ first ];
			float shadow = getShadow(
				shadowMap,
				sunLightShadow.shadowMapSize,
				sunLightShadow.shadowIntensity,
				sunLightShadow.shadowBias,
				sunLightShadow.shadowRadius,
				toShadowMap * vec4( vSunShadowWorldPosition.xyz + vSunShadowWorldNormal * offset, 1.0 )
			);
			shadow = mix( shadow, 1.0, smoothstep( farRange.z, farRange.y, viewDepth ) );

			${chunk.slice(end)}`;
}

ShaderChunk.shadowmap_pars_fragment = singleSunShadowLookup(ShaderChunk.shadowmap_pars_fragment);

/**
 * Haze that grows evenly with distance, so hills separate into layers. Nothing near the camera is touched: the
 * player's character always stays clear. Same inputs as three.js: fogDensity and the distance.
 */
export const HAZE_GLSL = /* glsl */ `
  float hazeAmount(float density, float distanceToCamera) {
    return 1.0 - exp(-density * max(distanceToCamera - 14.0, 0.0));
  }
`;

ShaderChunk.fog_pars_fragment = `${ShaderChunk.fog_pars_fragment}
#ifdef USE_FOG
${HAZE_GLSL}
#endif`;
ShaderChunk.fog_fragment = ShaderChunk.fog_fragment.replace(
  'float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
  'float fogFactor = hazeAmount( fogDensity, vFogDepth );'
);

/**
 * AgX alone keeps highlights soft but leaves midday pale. This is its "look" step: a bit more contrast and color.
 * It sits inside the tone mapping, so phones, which have no post-processing, get the same image as computers.
 */
ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
  'color = AgXOutsetMatrix * color;',
  `color = pow( color, vec3( 1.18 ) ) * 1.05;
	color = max( mix( vec3( dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), color, 1.2 ), vec3( 0.0 ) );
	color = AgXOutsetMatrix * color;`
);
