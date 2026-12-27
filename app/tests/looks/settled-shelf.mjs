export default async ({page, theme}) => {
  if (theme !== 'mordant') return;
  await page.waitForSelector('.m-shelf .m-book');
  await page.waitForFunction(() => !document.querySelector('.m-shelf [data-dry]'), null, {timeout: 50000});
};
