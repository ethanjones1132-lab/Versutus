/** A name the Material Symbols font lacks draws a crossed box on Android and web. */
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
  readdirSync(path: string, options: { recursive: boolean }): string[];
};
declare const __dirname: string;

test('every android and web symbol name in the app is in the font', () => {
  const root = `${__dirname}/../src`;
  const symbols = JSON.parse(
    nodeFs.readFileSync(`${__dirname}/../node_modules/expo-symbols/build/android/symbols.json`, 'utf8'),
  ) as Record<string, number>;
  const missing = nodeFs
    .readdirSync(root, { recursive: true })
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) =>
      [...nodeFs.readFileSync(`${root}/${file}`, 'utf8').matchAll(/\b(?:android|web):\s*'([a-z0-9_]+)'/g)]
        .filter((match) => !(match[1] in symbols))
        .map((match) => `${file}: ${match[1]}`),
    );
  expect(missing).toEqual([]);
});
