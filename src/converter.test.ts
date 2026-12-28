import { describe, expect, mock, test } from "bun:test";
import { convertOpenAPIToSkill } from "./converter.js";
import type { OpenAPISpec, Renderer, SchemaObject, Writer } from "./types.js";

// =============================================================================
// Test Fixtures
// =============================================================================

function createMinimalSpec(): OpenAPISpec {
	return {
		openapi: "3.0.0",
		info: { title: "Test API", version: "1.0.0" },
		paths: {},
	};
}

function createMockWriter() {
	const mkdirCalls: string[] = [];
	const writeFileCalls: Array<{ path: string; content: string }> = [];

	const writer: Writer = {
		mkdir: mock((path: string) => {
			mkdirCalls.push(path);
			return Promise.resolve();
		}),
		writeFile: mock((path: string, content: string) => {
			writeFileCalls.push({ path, content });
			return Promise.resolve();
		}),
	};

	return { writer, mkdirCalls, writeFileCalls };
}

function createMockRenderer(): Renderer {
	return {
		renderSkill: mock(() => "# SKILL"),
		renderResource: mock(() => "# RESOURCE"),
		renderOperation: mock(() => "# OPERATION"),
		renderSchema: mock(() => "# SCHEMA"),
		renderSchemaIndex: mock(() => "# SCHEMA INDEX"),
		renderAuthentication: mock(() => "# AUTH"),
	};
}

// =============================================================================
// Directory Structure
// =============================================================================

describe("convertOpenAPIToSkill - directory structure", () => {
	test("creates skill and references directories", async () => {
		const spec = createMinimalSpec();
		const { writer, mkdirCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		expect(mkdirCalls).toContain("/out/test-api");
		expect(mkdirCalls).toContain("/out/test-api/references/resources");
		expect(mkdirCalls).toContain("/out/test-api/references/operations");
		expect(mkdirCalls).toContain("/out/test-api/references/schemas");
	});

	test("creates schema prefix directories", async () => {
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			components: {
				schemas: {
					User: { type: "object" },
					Pet: { type: "object" },
				},
			},
		};
		const { writer, mkdirCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		expect(mkdirCalls).toContain("/out/test-api/references/schemas/User");
		expect(mkdirCalls).toContain("/out/test-api/references/schemas/Pet");
	});
});

// =============================================================================
// File Writing
// =============================================================================

describe("convertOpenAPIToSkill - file writing", () => {
	test("writes SKILL.md", async () => {
		const spec = createMinimalSpec();
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		const skillFile = writeFileCalls.find((c) => c.path.endsWith("SKILL.md"));
		expect(skillFile).toBeDefined();
		expect(skillFile?.path).toBe("/out/test-api/SKILL.md");
	});

	test("writes resource and operation files", async () => {
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			paths: {
				"/users": {
					get: { tags: ["users"], operationId: "getUsers", responses: {} },
				},
			},
		};
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		const resourceFile = writeFileCalls.find((c) =>
			c.path.includes("/resources/users.md"),
		);
		const operationFile = writeFileCalls.find((c) =>
			c.path.includes("/operations/getUsers.md"),
		);

		expect(resourceFile).toBeDefined();
		expect(operationFile).toBeDefined();
	});

	test("writes schema index and schema files", async () => {
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			components: {
				schemas: {
					User: { type: "object" },
					UserInput: { type: "object" },
				},
			},
		};
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		const indexFile = writeFileCalls.find((c) =>
			c.path.includes("/schemas/User/_index.md"),
		);
		const schemaFile1 = writeFileCalls.find((c) =>
			c.path.includes("/schemas/User/User.md"),
		);
		const schemaFile2 = writeFileCalls.find((c) =>
			c.path.includes("/schemas/User/UserInput.md"),
		);

		expect(indexFile).toBeDefined();
		expect(schemaFile1).toBeDefined();
		expect(schemaFile2).toBeDefined();
	});
});

// =============================================================================
// Form Request Bodies
// =============================================================================

describe("convertOpenAPIToSkill - form request bodies", () => {
	test.each([
		{ contentType: "multipart/form-data", binaryUpload: false },
		{ contentType: "application/x-www-form-urlencoded", binaryUpload: false },
		{ contentType: "multipart/form-data", binaryUpload: true },
	])("renders $contentType fields (binary upload: $binaryUpload)", async ({
		contentType,
		binaryUpload,
	}) => {
		const fields = [
			"files",
			"styleImageId",
			"sceneId",
			"composition",
			"prompt",
			"generationPath",
			"subDir",
		];
		const properties: Record<string, SchemaObject> = Object.fromEntries(
			fields.map((name) => [name, { type: "string" }]),
		);
		if (binaryUpload) {
			properties.files = { type: "string", format: "binary" };
		}
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			paths: {
				"/generate": {
					post: {
						operationId: "generateImage",
						requestBody: {
							required: true,
							content: {
								[contentType]: {
									schema: {
										type: "object",
										properties,
										...(binaryUpload ? { required: ["files"] } : {}),
									},
								},
							},
						},
						responses: { "200": { description: "OK" } },
					},
				},
			},
		};
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, { outputDir: "/out", writer });

		const operation = writeFileCalls.find((c) =>
			c.path.endsWith("/operations/generateImage.md"),
		)?.content;
		expect(operation).toBeDefined();
		expect(operation).toContain("## Request Body");
		expect(operation).toContain("**Required:** Yes");
		expect(operation).toContain(`**Content Types:** \`${contentType}\``);
		expect(operation).toContain("**Schema** (inline):");
		for (const field of fields) {
			const isBinary = binaryUpload && field === "files";
			expect(operation).toContain(
				`| \`${field}\` | ${isBinary ? "string (binary)" : "string"} | ${isBinary ? "Yes" : "No"} |  |`,
			);
		}
	});
});

// =============================================================================
// Complete Enums
// =============================================================================

describe("convertOpenAPIToSkill - complete enums", () => {
	test.each([
		{
			type: "string" as const,
			values: ["active", "inactive", "pending", "archived", "deleted"],
		},
		{ type: "integer" as const, values: [0, 1, 2, 3, 4] },
	])("preserves all $type enum values in markdown tables", async ({
		type,
		values,
	}) => {
		const enumSchema: SchemaObject = { type, enum: values };
		const objectSchema: SchemaObject = {
			type: "object",
			properties: {
				state: enumSchema,
				details: { type: "object", properties: { state: enumSchema } },
			},
		};
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			paths: {
				"/items": {
					post: {
						operationId: "createItem",
						parameters: [{ name: "state", in: "query", schema: enumSchema }],
						requestBody: {
							content: { "application/json": { schema: objectSchema } },
						},
						responses: {
							"200": {
								description: "OK",
								content: { "application/json": { schema: objectSchema } },
							},
						},
					},
				},
			},
			components: { schemas: { Item: objectSchema } },
		};
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, { outputDir: "/out", writer });

		const operation = writeFileCalls.find((c) =>
			c.path.endsWith("/operations/createItem.md"),
		)?.content;
		const schema = writeFileCalls.find((c) =>
			c.path.endsWith("/schemas/Item/Item.md"),
		)?.content;
		const enumType = `enum: ${values.join(", ")}`;
		expect(operation).toBeDefined();
		expect(schema).toBeDefined();
		// Query parameter, request fields, and response fields (including nested fields).
		expect(operation?.split(enumType)).toHaveLength(6);
		// Named schema fields, including nested fields.
		expect(schema?.split(enumType)).toHaveLength(3);
		expect(operation).not.toContain("...");
		expect(schema).not.toContain("...");
	});
});

test("escapes pipes only in Markdown table cells", async () => {
	const schema: SchemaObject = {
		type: "object",
		description: "One | two",
		properties: {
			state: { type: "string", enum: ["a|b", "c"], description: "A | B" },
			details: {
				type: "object",
				properties: { "first|last": { type: "string", description: "X | Y" } },
			},
		},
	};
	const spec: OpenAPISpec = {
		...createMinimalSpec(),
		paths: {
			"/items": {
				post: {
					tags: ["items"],
					operationId: "createItem",
					summary: "Create | save",
					parameters: [
						{
							name: "id",
							in: "query",
							description: "ID \\| slug | name",
							schema: { type: "string" },
						},
					],
					requestBody: { content: { "application/json": { schema } } },
					responses: { "200": { description: "OK | cached" } },
				},
			},
		},
		components: { schemas: { Item: schema } },
	};
	const { writer, writeFileCalls } = createMockWriter();
	await convertOpenAPIToSkill(spec, { outputDir: "/out", writer });
	const file = (path: string) =>
		writeFileCalls.find((c) => c.path.endsWith(path))?.content;

	expect(file("/resources/items.md")).toContain("| Create \\| save | [View]");
	const operation = file("/operations/createItem.md");
	expect(operation).toContain("Create | save");
	expect(operation).toContain("| ID \\| slug \\| name |");
	expect(operation).toContain("| 200 | OK \\| cached |");
	const item = file("/schemas/Item/Item.md");
	for (const content of [operation, item]) {
		expect(content).toContain("| enum: a\\|b, c | No | A \\| B |");
		expect(content).toContain("| `first\\|last` | string | No | X \\| Y |");
	}
	expect(item).toContain("One | two");
	expect(file("/schemas/Item/_index.md")).toContain("| object | One \\| two |");
});

// =============================================================================
// Case Strategy
// =============================================================================

describe("convertOpenAPIToSkill - caseStrategy: lowercase", () => {
	const specWithCaseConflict: OpenAPISpec = {
		...createMinimalSpec(),
		components: {
			schemas: {
				alert: { type: "object", properties: { labels: { type: "object" } } },
				Alert: {
					type: "object",
					properties: { state: { type: "string" } },
				},
				AlertGroup: {
					type: "object",
					properties: {
						alerts: {
							type: "array",
							items: { $ref: "#/components/schemas/Alert" },
						},
					},
				},
			},
		},
	};

	test("lowercases schema directory names", async () => {
		const { writer, mkdirCalls } = createMockWriter();

		await convertOpenAPIToSkill(specWithCaseConflict, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
			caseStrategy: "lowercase",
		});

		const schemaDirs = mkdirCalls.filter((p) => p.includes("/schemas/"));
		// Only one directory "alert", no "Alert"
		expect(schemaDirs).toContain("/out/test-api/references/schemas/alert");
		expect(schemaDirs).not.toContain("/out/test-api/references/schemas/Alert");
	});

	test("lowercases schema filenames", async () => {
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(specWithCaseConflict, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
			caseStrategy: "lowercase",
		});

		const schemaFiles = writeFileCalls
			.filter((c) => c.path.includes("/schemas/"))
			.map((c) => c.path);

		// All filenames should be lowercase
		for (const path of schemaFiles) {
			const fileName = path.split("/").pop();
			expect(fileName).toBe(fileName?.toLowerCase());
		}
	});

	test("disambiguates colliding filenames with numeric suffix", async () => {
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(specWithCaseConflict, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
			caseStrategy: "lowercase",
		});

		const schemaFiles = writeFileCalls
			.filter((c) => c.path.includes("/schemas/alert/"))
			.map((c) => c.path.split("/").pop())
			.sort();

		// "alert" and "Alert" both become "alert.md" → disambiguate
		expect(schemaFiles).toContain("alert.md");
		expect(schemaFiles).toContain("alert-2.md");
		expect(schemaFiles).toContain("alertgroup.md");
		expect(schemaFiles).toContain("_index.md");
	});

	test("disambiguates triple collision with incremental suffixes", async () => {
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			components: {
				schemas: {
					foo: { type: "object" },
					Foo: { type: "object" },
					FOO: { type: "object" },
				},
			},
		};
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
			caseStrategy: "lowercase",
		});

		const schemaFiles = writeFileCalls
			.filter(
				(c) => c.path.includes("/schemas/") && !c.path.endsWith("_index.md"),
			)
			.map((c) => c.path.split("/").pop())
			.sort();

		expect(schemaFiles).toEqual(["foo-2.md", "foo-3.md", "foo.md"]);
	});

	test("without caseStrategy, preserves original casing", async () => {
		const { writer, mkdirCalls } = createMockWriter();

		await convertOpenAPIToSkill(specWithCaseConflict, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		// Should have both Alert and alert directories
		const schemaDirs = mkdirCalls.filter((p) => p.includes("/schemas/"));
		expect(schemaDirs).toContain("/out/test-api/references/schemas/Alert");
		expect(schemaDirs).toContain("/out/test-api/references/schemas/alert");
	});
});

// =============================================================================
// Authentication Conditional Logic
// =============================================================================

describe("convertOpenAPIToSkill - authentication", () => {
	test("writes authentication.md when authSchemes present", async () => {
		const spec: OpenAPISpec = {
			...createMinimalSpec(),
			components: {
				securitySchemes: {
					BearerAuth: { type: "http", scheme: "bearer" },
				},
			},
		};
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		const authFile = writeFileCalls.find((c) =>
			c.path.includes("authentication.md"),
		);
		expect(authFile).toBeDefined();
		expect(authFile?.path).toBe("/out/test-api/references/authentication.md");
	});

	test("skips authentication.md when no authSchemes", async () => {
		const spec = createMinimalSpec();
		const { writer, writeFileCalls } = createMockWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		const authFile = writeFileCalls.find((c) =>
			c.path.includes("authentication.md"),
		);
		expect(authFile).toBeUndefined();
	});
});

// =============================================================================
// Static Asset Overlay (--assets)
// =============================================================================

function createOrderTrackingWriter() {
	const order: string[] = [];
	const copyDirCalls: Array<{ src: string; dest: string }> = [];

	const writer: Writer = {
		mkdir: mock(() => Promise.resolve()),
		writeFile: mock((path: string) => {
			order.push(`write:${path}`);
			return Promise.resolve();
		}),
		copyDir: mock((src: string, dest: string) => {
			order.push(`copyDir:${src}->${dest}`);
			copyDirCalls.push({ src, dest });
			return Promise.resolve();
		}),
	};

	return { writer, order, copyDirCalls };
}

describe("convertOpenAPIToSkill - asset overlay", () => {
	test("overlays assetsDir onto the skill dir after generation", async () => {
		const spec = createMinimalSpec();
		const { writer, order, copyDirCalls } = createOrderTrackingWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			assetsDir: "/assets/test",
			renderer: createMockRenderer(),
			writer,
		});

		// Copied exactly once, into the skill dir, with the source assets dir.
		expect(copyDirCalls).toEqual([
			{ src: "/assets/test", dest: "/out/test-api" },
		]);

		// Applied AFTER generation so assets override generated files.
		const lastWriteIdx = order.findLastIndex((e) => e.startsWith("write:"));
		const copyIdx = order.findIndex((e) => e.startsWith("copyDir:"));
		expect(copyIdx).toBeGreaterThan(lastWriteIdx);
	});

	test("does not copy when assetsDir is absent", async () => {
		const spec = createMinimalSpec();
		const { writer, copyDirCalls } = createOrderTrackingWriter();

		await convertOpenAPIToSkill(spec, {
			outputDir: "/out",
			renderer: createMockRenderer(),
			writer,
		});

		expect(copyDirCalls).toEqual([]);
	});

	test("throws when assetsDir is set but the writer lacks copyDir", async () => {
		const spec = createMinimalSpec();
		const writer: Writer = {
			mkdir: mock(() => Promise.resolve()),
			writeFile: mock(() => Promise.resolve()),
		};

		await expect(
			convertOpenAPIToSkill(spec, {
				outputDir: "/out",
				assetsDir: "/assets/test",
				renderer: createMockRenderer(),
				writer,
			}),
		).rejects.toThrow(/copyDir/);
	});
});
