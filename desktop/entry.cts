// Electron's default app loads standalone script paths as CommonJS.
import('./main.ts').catch(error => {
  console.error(error);
  process.exit(1);
});
