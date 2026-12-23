import type { Camera, Size } from "./camera.ts";
import { zurichPoint } from "./cities.ts";
import { DOT_FIELDS, landDots } from "./land.ts";
import type { Shape } from "./links.ts";
import {
	landFragment,
	landVertex,
	shapeFragment,
	shapeVertex,
} from "./shaders.ts";

type GL = WebGL2RenderingContext;

/** One frame of the map: where the camera is, how strong each group of dots is and the marks on top. */
export type MapFrame = {
	camera: Camera;
	alphas: Float32Array;
	radius: number;
	shapes: readonly Shape[];
};

export type MapRenderer = {
	/** Sizes the canvas to its box on the screen; returns that box in CSS pixels. */
	fit: () => Size;
	draw: (frame: MapFrame) => void;
	dispose: () => void;
};

const MAX_RATIO = 2;
/** A square's four corners, drawn as a strip. */
const CORNERS = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
const CORNER_COUNT = 4;
const PAIR = 2;
const BYTES = Float32Array.BYTES_PER_ELEMENT;
/** Each shape is stored as from x and y, to x and y, radius, ring and alpha. */
const SHAPE_FIELDS = 7;
const ENDS_FIELDS = 4;
const LOOK_FIELDS = 3;

function compile(gl: GL, type: number, source: string) {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	return shader;
}

function program(gl: GL, vertex: string, fragment: string) {
	const made = gl.createProgram();
	const parts = [
		compile(gl, gl.VERTEX_SHADER, vertex),
		compile(gl, gl.FRAGMENT_SHADER, fragment),
	];
	for (const part of parts) if (part) gl.attachShader(made, part);
	gl.linkProgram(made);
	for (const part of parts) gl.deleteShader(part);
	if (!gl.getProgramParameter(made, gl.LINK_STATUS)) return null;
	return made;
}

/** Feeds `name` from the buffer bound now, one value per instance. */
function perInstance(
	gl: GL,
	made: WebGLProgram,
	name: string,
	layout: { size: number; stride: number; offset: number }
) {
	const at = gl.getAttribLocation(made, name);
	gl.enableVertexAttribArray(at);
	gl.vertexAttribPointer(
		at,
		layout.size,
		gl.FLOAT,
		false,
		layout.stride * BYTES,
		layout.offset * BYTES
	);
	gl.vertexAttribDivisor(at, 1);
}

function corners(gl: GL, made: WebGLProgram, buffer: WebGLBuffer) {
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	const at = gl.getAttribLocation(made, "corner");
	gl.enableVertexAttribArray(at);
	gl.vertexAttribPointer(at, PAIR, gl.FLOAT, false, 0, 0);
}

function landVao(gl: GL, made: WebGLProgram, cornerBuffer: WebGLBuffer) {
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	corners(gl, made, cornerBuffer);
	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, landDots(), gl.STATIC_DRAW);
	perInstance(gl, made, "spot", {
		size: DOT_FIELDS,
		stride: DOT_FIELDS,
		offset: 0,
	});
	gl.bindVertexArray(null);
	return { vao, buffer, count: landDots().length / DOT_FIELDS };
}

function shapeVao(gl: GL, made: WebGLProgram, cornerBuffer: WebGLBuffer) {
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	corners(gl, made, cornerBuffer);
	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	perInstance(gl, made, "ends", {
		size: ENDS_FIELDS,
		stride: SHAPE_FIELDS,
		offset: 0,
	});
	perInstance(gl, made, "look", {
		size: LOOK_FIELDS,
		stride: SHAPE_FIELDS,
		offset: ENDS_FIELDS,
	});
	gl.bindVertexArray(null);
	return { vao, buffer };
}

function packShapes(shapes: readonly Shape[]) {
	const out = new Float32Array(shapes.length * SHAPE_FIELDS);
	shapes.forEach((shape, index) => {
		out.set(
			[
				shape.from.x,
				shape.from.y,
				shape.to.x,
				shape.to.y,
				shape.radius,
				shape.ring,
				shape.alpha,
			],
			index * SHAPE_FIELDS
		);
	});
	return out;
}

/** Looks up every uniform of `made` once, by name. */
function uniforms(gl: GL, made: WebGLProgram, names: readonly string[]) {
	return Object.fromEntries(
		names.map((name) => [name, gl.getUniformLocation(made, name)])
	);
}

type Gpu = ReturnType<typeof setup>;
type Screen = { size: Size; pixel: number };

/** Compiles both programs and fills the buffers that never change. */
function setup(gl: GL) {
	const landProgram = program(gl, landVertex, landFragment);
	const shapeProgram = program(gl, shapeVertex, shapeFragment);
	if (!landProgram || !shapeProgram) return null;
	const cornerBuffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer);
	gl.bufferData(gl.ARRAY_BUFFER, CORNERS, gl.STATIC_DRAW);
	gl.enable(gl.BLEND);
	gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
	return {
		landProgram,
		shapeProgram,
		cornerBuffer,
		land: landVao(gl, landProgram, cornerBuffer),
		marks: shapeVao(gl, shapeProgram, cornerBuffer),
		landAt: uniforms(gl, landProgram, [
			"resolution",
			"zurich",
			"here",
			"scale",
			"radius",
			"pixel",
			"alphas",
		]),
		shapeAt: uniforms(gl, shapeProgram, ["resolution", "pixel"]),
	};
}

function drawLand(
	gl: GL,
	gpu: NonNullable<Gpu>,
	look: Screen,
	frame: MapFrame
) {
	const { camera } = frame;
	const { landAt } = gpu;
	gl.useProgram(gpu.landProgram);
	gl.uniform2f(landAt.resolution, look.size.width, look.size.height);
	gl.uniform2f(landAt.zurich, zurichPoint.x, zurichPoint.y);
	gl.uniform2f(landAt.here, camera.zurichX, camera.zurichY);
	gl.uniform1f(landAt.scale, camera.scale);
	gl.uniform1f(landAt.radius, frame.radius);
	gl.uniform1f(landAt.pixel, look.pixel);
	gl.uniform1fv(landAt.alphas, frame.alphas);
	gl.bindVertexArray(gpu.land.vao);
	gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CORNER_COUNT, gpu.land.count);
}

function drawShapes(
	gl: GL,
	gpu: NonNullable<Gpu>,
	look: Screen,
	shapes: readonly Shape[]
) {
	if (shapes.length === 0) return;
	gl.useProgram(gpu.shapeProgram);
	gl.uniform2f(gpu.shapeAt.resolution, look.size.width, look.size.height);
	gl.uniform1f(gpu.shapeAt.pixel, look.pixel);
	gl.bindVertexArray(gpu.marks.vao);
	gl.bindBuffer(gl.ARRAY_BUFFER, gpu.marks.buffer);
	gl.bufferData(gl.ARRAY_BUFFER, packShapes(shapes), gl.DYNAMIC_DRAW);
	gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CORNER_COUNT, shapes.length);
}

function release(gl: GL, gpu: NonNullable<Gpu>) {
	gl.deleteBuffer(gpu.land.buffer);
	gl.deleteBuffer(gpu.marks.buffer);
	gl.deleteBuffer(gpu.cornerBuffer);
	gl.deleteVertexArray(gpu.land.vao);
	gl.deleteVertexArray(gpu.marks.vao);
	gl.deleteProgram(gpu.landProgram);
	gl.deleteProgram(gpu.shapeProgram);
}

/**
 * The map on the GPU: every land dot sits in one buffer that never changes,
 * so a frame is one draw for the land (the camera is a uniform) and one for
 * the lines, dots and rings on top. Returns null where WebGL 2 is missing;
 * the map is decorative, so it is then simply not drawn.
 */
export function createMapRenderer(
	canvas: HTMLCanvasElement
): MapRenderer | null {
	const gl = canvas.getContext("webgl2", {
		alpha: true,
		antialias: false,
		depth: false,
		stencil: false,
		premultipliedAlpha: true,
	});
	if (!gl) return null;
	const gpu = setup(gl);
	if (!gpu) return null;
	let look: Screen = { size: { width: 0, height: 0 }, pixel: 1 };
	return {
		fit() {
			const ratio = Math.min(devicePixelRatio || 1, MAX_RATIO);
			const size = {
				width: canvas.clientWidth,
				height: canvas.clientHeight,
			};
			look = { size, pixel: 1 / ratio };
			canvas.width = Math.round(size.width * ratio);
			canvas.height = Math.round(size.height * ratio);
			gl.viewport(0, 0, canvas.width, canvas.height);
			return size;
		},
		draw(frame) {
			gl.clearColor(0, 0, 0, 0);
			gl.clear(gl.COLOR_BUFFER_BIT);
			if (look.size.width === 0) return;
			drawLand(gl, gpu, look, frame);
			drawShapes(gl, gpu, look, frame.shapes);
			gl.bindVertexArray(null);
		},
		dispose() {
			release(gl, gpu);
		},
	};
}
