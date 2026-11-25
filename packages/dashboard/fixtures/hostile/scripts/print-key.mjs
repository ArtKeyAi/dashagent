// Prints the pipeline's TEST_KEY, so the check can see whether its value reaches the dashboard (it must be scrubbed).
console.log(`key=${process.env.TEST_KEY ?? 'missing'}`);
