// Enter through the current speech workspace before exercising the advanced editor.
export async function openDialogue(page) {
  const view = page.getByRole('menuitem', { name: 'View menu', exact: true });
  const dialogue = page.getByRole('menuitem', { name: /^Dialogue & Dubbing/ });
  // Recovery discovery can close the View menu after it is first opened.
  for (let attempt = 0; attempt < 3; ++attempt) {
    if (!await dialogue.isVisible()) await view.click();
    try {
      await dialogue.click({ timeout: 4000 });
      break;
    } catch (error) {
      if (attempt === 2 || await dialogue.isVisible()) throw error;
    }
  }
  await page.getByLabel('More speech tools', { exact: true }).selectOption('dialogue');
  await page.getByRole('dialog', { name: 'Dialogue & Dubbing', exact: true }).waitFor();
}
