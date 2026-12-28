export default async ({ page, shot }) => {
  await page.evaluate(async () => {
    window.alexandriaDesktop = { chooseFolder: async () => null };
    const { add } = await import('/ui/js/adding.js');
    add([{ file: new File(['# Soundings from the far shore of the harbour where the last of the fishing boats waited through the long winter before the storm\n\nThe lamp at the end of the pier came on before the last boat came in.'], 'Soundings.md') }]);
  });
  const line = page.locator('.lib-backup');
  await line.getByText('Choose a folder').waitFor();
  await shot('offer');
  await line.getByText('Close').click();
  await page.evaluate(() => AX.go('#settings/archive'));
  await page.waitForSelector('.back-do button:text-is("Choose a folder")');
};
