import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";

// Server deps bundled to cut file opens at cold start. better-sqlite3 and
// drizzle-orm/better-sqlite3 stay out: they use path/fs, which breaks on
// Vercel.
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-zod", // Only drizzle-zod, NOT drizzle-orm (which includes better-sqlite3)
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
  "@supabase/supabase-js",
];

import { cp } from "fs/promises";

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("copying public/data to client/public/data...");
  try {
    const publicDataPath = join(process.cwd(), "public", "data");
    const clientPublicDataPath = join(process.cwd(), "client", "public", "data");
    if (existsSync(publicDataPath)) {
      await cp(publicDataPath, clientPublicDataPath, { recursive: true });
      console.log("public/data copied to client/public/data");
    }
  } catch (error: any) {
    console.warn("Could not copy public/data:", error.message);
  }

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // The Vercel serverless function, with every server dependency bundled.
  console.log("building API function...");
  await esbuild({
    entryPoints: ["script/api-index-source.ts"],
    platform: "node",
    bundle: true,
    format: "esm",
    outfile: "api/index.mjs",
    // ESM output has no `require`, so a bundled CommonJS dependency that calls
    // require() at runtime throws "Dynamic require of \"path\" is not
    // supported". Marking builtins external only rewrites static imports. This
    // recreates require, __filename and __dirname.
    banner: {
      js: [
        `import { createRequire as __createRequire } from 'module';`,
        `import { fileURLToPath as __fileURLToPath } from 'url';`,
        `import { dirname as __pathDirname } from 'path';`,
        `const require = __createRequire(import.meta.url);`,
        `const __filename = __fileURLToPath(import.meta.url);`,
        `const __dirname = __pathDirname(__filename);`,
      ].join("\n"),
    },
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: [
      "@vercel/node",
      "path",
      "fs",
      "fs/promises",
      "http",
      "https",
      "url",
      "crypto",
      "util",
      "stream",
      "events",
      "buffer",
      "os",
      "net",
      "tls",
      "zlib",
      "querystring",
      // Exclude packages that use path/fs (not needed for Vercel API)
      "better-sqlite3",
      "drizzle-orm/better-sqlite3",
      "drizzle-orm",
      "drizzle-orm/sqlite-core",
      "drizzle-zod",
      // Exclude server files that use path/fs
      "../server/db",
      "../server/vite",
      "../server/static",
      "../server/index"
    ],
    logLevel: "info",
  });

  console.log("copying public/data folder...");
  try {
    const publicDataPath = join(process.cwd(), "public", "data");
    const distPublicDataPath = join(process.cwd(), "dist", "public", "data");
    if (existsSync(publicDataPath)) {
      await cp(publicDataPath, distPublicDataPath, { recursive: true });
      console.log("public/data folder copied successfully");
    }
  } catch (error: any) {
    if (error.code !== "ENOENT") {
      console.warn("Could not copy public/data folder:", error.message);
    }
  }
  
  console.log("copying database folder...");
  try {
    await cp("database", "dist/database", { recursive: true });
    console.log("database folder copied successfully");
  } catch (error: any) {
    if (error.code !== "ENOENT") {
      console.warn("Could not copy database folder:", error.message);
    }
  }
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
