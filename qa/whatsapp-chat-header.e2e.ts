import { expect, test, type Page } from "@playwright/test";

const artifactDir = "output/playwright/whatsapp-chat-header";

async function openHeader(page: Page, width: number, labels: string[], linked = true, full = false) {
  await page.setViewportSize({ width, height: 900 });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["localhost", "127.0.0.1"].includes(url.hostname)) return route.continue();
    if (url.pathname.endsWith("/functions/v1/whatsapp-manager")) return route.fulfill({ json: { ok: true, messages: [], contacts: [], groups: [] } });
    return route.abort("blockedbyclient");
  });
  await page.goto(`/qa/whatsapp-chat-header-fixture.html?labels=${encodeURIComponent(labels.join(","))}&linked=${linked ? 1 : 0}&full=${full ? 1 : 0}`);
  await page.getByRole("button", { name: /Abrir conversa com Contato Sintetico/ }).click();
  await expect(page.getByRole("combobox", { name: "Status do atendimento" })).toBeAttached();
}

/** Visible size of the pieces of the conversation header, in CSS pixels. */
async function measure(page: Page) {
  return page.evaluate(() => {
    const status = document.querySelector('[aria-label="Status do atendimento"]')!;
    const owner = document.querySelector('[aria-label="Responsável pela conversa"]')!;
    const edit = document.querySelector('[aria-label="Editar nome da conversa"]')!;
    const name = edit.previousElementSibling!;
    const notes = document.querySelector('[aria-label="Notas internas"]')!;
    const header = notes.parentElement!.parentElement!;
    const rect = (element: Element) => element.getBoundingClientRect();
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    const actions = [...notes.parentElement!.children].filter((child) => rect(child).width > 0);
    const box = rect(header);
    return {
      status: Math.round(rect(status).width), owner: Math.round(rect(owner).width), name: Math.round(rect(name).width),
      headerHeight: Math.round(box.height),
      overlap: [status, owner, name, edit].some((left) => actions.some((right) => overlaps(rect(left), rect(right)))),
      actionsOutside: actions.filter((child) => rect(child).right > box.right + 1 || rect(child).left < box.left - 1).length,
    };
  });
}

const many = ["Financeiro", "Primeiro contato feito"];
for (const width of [640, 768, 1024, 1280, 1440, 2000]) {
  for (const labels of [[], many, [...many, "Aguardando retorno do aluno"]]) {
    for (const linked of [true, false]) {
      test(`cabeçalho legível em ${width}px, ${labels.length} etiquetas, ${linked ? "com" : "sem"} aluno`, async ({ page }) => {
        await openHeader(page, width, labels, linked);
        const size = await measure(page);
        await page.screenshot({ path: `${artifactDir}/${width}-${labels.length}-${linked ? "aluno" : "sem"}.png` });
        expect(size.status).toBeGreaterThanOrEqual(100);
        expect(size.owner).toBeGreaterThanOrEqual(90);
        expect(size.name).toBeGreaterThanOrEqual(90);
        expect(size.overlap).toBe(false);
        expect(size.actionsOutside).toBe(0);
      });
    }
  }
}
for (const width of [320, 360, 390]) {
  for (const labels of [[], many]) {
    for (const comfort of [false, true]) {
      test(`celular ${width}px, ${labels.length} etiquetas${comfort ? ", texto maior da secretária" : ""}`, async ({ page }) => {
        await openHeader(page, width, labels);
        if (comfort) await page.evaluate(() => { document.documentElement.style.fontSize = "17px"; });
        const size = await measure(page);
        await page.screenshot({ path: `${artifactDir}/${width}-${labels.length}${comfort ? "-conforto" : ""}.png` });
        expect(size.name).toBeGreaterThanOrEqual(90);
        expect(size.overlap).toBe(false);
        expect(size.actionsOutside).toBe(0);
        // Os quatro botões continuam clicáveis: nada por cima e nada cortado.
        for (const name of ["Notas internas", "Exportar conversa", "Abrir pré-cadastro", "Abrir contexto da conversa"]) {
          await page.getByRole("button", { name }).click({ trial: true });
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }
  }
}
test("tela larga mantém tudo em uma linha", async ({ page }) => {
  await openHeader(page, 2000, many, true, true);
  const size = await measure(page);
  expect(size.headerHeight).toBeLessThan(100);
  expect(size.overlap).toBe(false);
});
