/*
 * The map's two GPU programs. Both draw every mark as a small square, one per
 * instance, and cut the round shape out of it in the fragment shader with a
 * soft edge one screen pixel wide, so marks stay sharp at any zoom. Positions
 * are in CSS pixels; `resolution` turns them into clip space. Colours are
 * premultiplied white.
 */

import { LEVELS, RINGS } from "./lattice.ts";

/** Land dots: map units placed by the camera; the group picks the alpha. */
export const landVertex = `#version 300 es
in vec2 corner;
in vec3 spot;
uniform vec2 resolution;
uniform vec2 zurich;
uniform vec2 here;
uniform float scale;
uniform float radius;
uniform float pixel;
uniform float alphas[${LEVELS * RINGS}];
out vec2 local;
out float alpha;
void main() {
	alpha = alphas[int(spot.z + 0.5)];
	float extent = radius + pixel;
	local = corner * extent;
	vec2 at = here + (spot.xy - zurich) * scale + local;
	vec2 clip = at / resolution * 2.0 - 1.0;
	gl_Position = alpha < 0.005 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

export const landFragment = `#version 300 es
precision highp float;
in vec2 local;
in float alpha;
uniform float radius;
uniform float pixel;
out vec4 color;
void main() {
	float cover = clamp((radius - length(local)) / pixel + 0.5, 0.0, 1.0);
	color = vec4(alpha * cover);
}`;

/** Lines, dots and rings: a line from one point to another, or a ring around it. */
export const shapeVertex = `#version 300 es
in vec2 corner;
in vec4 ends;
in vec3 look;
uniform vec2 resolution;
uniform float pixel;
out vec2 point;
flat out vec4 line;
flat out vec3 shape;
void main() {
	vec2 from = ends.xy;
	vec2 to = ends.zw;
	float reach = look.x + look.y * 0.5 + pixel;
	vec2 axis = to - from;
	float size = length(axis);
	vec2 along = size > 0.0001 ? axis / size : vec2(1.0, 0.0);
	vec2 across = vec2(-along.y, along.x);
	point = (from + to) * 0.5 + along * corner.x * (size * 0.5 + reach) + across * corner.y * reach;
	line = ends;
	shape = look;
	vec2 clip = point / resolution * 2.0 - 1.0;
	gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

export const shapeFragment = `#version 300 es
precision highp float;
in vec2 point;
flat in vec4 line;
flat in vec3 shape;
uniform float pixel;
out vec4 color;
void main() {
	vec2 axis = line.zw - line.xy;
	float along = clamp(dot(point - line.xy, axis) / max(dot(axis, axis), 0.000001), 0.0, 1.0);
	float away = length(point - line.xy - axis * along);
	float edge = shape.y > 0.0 ? shape.y * 0.5 - abs(away - shape.x) : shape.x - away;
	float cover = clamp(edge / pixel + 0.5, 0.0, 1.0);
	color = vec4(shape.z * cover);
}`;
