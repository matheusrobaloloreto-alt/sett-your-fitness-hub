import { test, expect } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
let videoDir: string;
let videoPath: string;
test.beforeAll(() => {
  videoDir = mkdtempSync(join(tmpdir(), 'sett-video-qa-'));
  videoPath = join(videoDir, 'synthetic.mp4');
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath]);
});
test.afterAll(() => { if (videoDir) rmSync(videoDir, { recursive: true, force: true }); });
// The production component and browser codec/canvas/PDF run unchanged. Backend
// responses are synthetic; no hosted acceptance or clinical validity is claimed.
test.setTimeout(120_000);
for (const failure of ['none', 'upload', 'assessment-ack', 'frame-ack', 'completion-ack'] as const) {
  test(`real video save: ${failure}`, async ({ page, baseURL }) => {
    const assessments: Record<string, any>[] = [];
    const frames: Record<string, any>[] = [];
    const analysis: Record<string, any>[] = [];
    const unexpected: string[] = [];
    let assessmentPosts = 0, pdfWrites = 0;
    let pdf = false, injectFailure = failure !== 'none', confirmationDropped = false;
    const completions: unknown[] = [];
    const origin = new URL(baseURL!).origin;
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin === origin) return route.continue();
      const json = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: { 'access-control-allow-origin': '*' } });
      if (url.hostname === 'fonts.googleapis.com') return route.fulfill({ body: '', contentType: 'text/css' });
      if (url.hostname !== 'sett-qa-fixture.supabase.co') { unexpected.push(url.origin); return route.abort(); }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*' } });
      if (url.pathname.endsWith('/ai-functional-assessment')) {
        const body = req.postDataJSON(); analysis.push(body);
        return json({ assessment_json: { relatorio_para_aluno: 'Laudo sintético revisado', restricoes: [] }, report_text: 'Laudo sintético revisado', frame_findings: body.frames.map((f: any) => ({ frameId: f.frameId, findings: f.findings })) });
      }
      if (url.pathname.endsWith('/functional_assessments') && req.method() === 'POST') {
        assessmentPosts++;
        const row = req.postDataJSON();
        if (assessments.some(a => a.id === row.id)) return json({ code: '23505', message: 'duplicate id' }, 409);
        assessments.push(row);
        if (injectFailure && failure === 'assessment-ack') return route.abort('failed');
        return json({ id: row.id });
      }
      if (url.pathname.endsWith('/functional_assessments') && req.method() === 'GET') {
        expect(url.searchParams.get('company_id')).toBe('eq.00000000-0000-4000-8000-000000000104');
        expect(url.searchParams.get('student_id')).toBe('eq.00000000-0000-4000-8000-000000000101');
        if (injectFailure && failure === 'assessment-ack') { confirmationDropped = true; return route.abort('failed'); }
        const row = assessments.find(a => 'eq.' + a.id === url.searchParams.get('id'));
        return json(row ? { id: row.id } : null);
      }
      if (url.pathname.endsWith('/functional_assessments') && req.method() === 'PATCH') {
        const completingId = url.searchParams.get('id')?.slice(3);
        expect(frames.filter(f => f.assessment_id === completingId).length).toBe(analysis.at(-1)!.frames.length);
        expect(url.searchParams.get('company_id')).toBe('eq.00000000-0000-4000-8000-000000000104');
        expect(url.searchParams.get('student_id')).toBe('eq.00000000-0000-4000-8000-000000000101');
        completions.push(req.postDataJSON());
        expect(req.postDataJSON()).toMatchObject({ status: 'completed' });
        if (injectFailure && failure === 'completion-ack') return route.abort('failed');
        return json({ id: completingId });
      }
      if (url.pathname.endsWith('/assessment_frames') && req.method() === 'POST') {
        const row = req.postDataJSON();
        if (frames.some(f => f.id === row.id)) return json({ code: '23505', message: 'duplicate id' }, 409);
        frames.push(row);
        if (injectFailure && failure === 'frame-ack' && row.frame_index === 1) return route.abort('failed');
        return json({});
      }
      if (url.pathname.endsWith('/assessment_frames') && req.method() === 'GET') {
        expect(url.searchParams.get('company_id')).toBe('eq.00000000-0000-4000-8000-000000000104');
        expect(url.searchParams.get('assessment_id')).toBe('eq.' + assessments[0].id);
        expect(url.searchParams.get('frame_index')).toBe('eq.1');
        if (injectFailure && failure === 'frame-ack') { confirmationDropped = true; return route.abort('failed'); }
        const row = frames.find(f => 'eq.' + f.id === url.searchParams.get('id'));
        return json(row ? { id: row.id } : null);
      }
      if (url.pathname.startsWith('/storage/v1/object/')) {
        if (injectFailure && failure === 'upload' && url.pathname.includes('/assessment-frames/') && url.pathname.endsWith('frame_1.jpg')) return json({ message: 'synthetic upload failure' }, 500);
        if (url.pathname.endsWith('.pdf')) { pdf = true; pdfWrites++; }
        return json({ Key: url.pathname });
      }
      if (url.pathname.endsWith('/students')) return json({ full_name: 'Synthetic Student' });
      if (url.pathname.endsWith('/companies')) return json({ name: 'Synthetic Company' });
      if (url.pathname.endsWith('/platform_settings')) return json({ logo_url: null });
      if (url.pathname.startsWith('/rest/v1/') && req.method() === 'GET') return json([]);
      if (url.pathname.endsWith('/student_files') && req.method() === 'POST') return json({});
      unexpected.push(req.method() + ' ' + url.pathname); return route.abort();
    });
    await page.goto('/qa/round8-video-fixture.html');
    const upload = page.locator('input[type=file]').first();
    await expect(upload).toBeEnabled();
    await upload.setInputFiles(videoPath);
    await expect(page.getByRole('button', { name: /Analisar \d+ cortes/ })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Adicionar compensação' }).first().click();
    await page.getByPlaceholder('Descrição da compensação').first().fill('Achado sintético revisado pelo professor');
    const save = page.getByRole('button', { name: 'Salvar avaliação funcional', exact: true });
    await save.click();
    await expect.poll(() => assessments.length).toBe(1);
    expect(assessments[0]).toMatchObject({ status: 'pending', source: 'video', report_text: 'Laudo sintético revisado' });
    expect(analysis[0].frames[0].findings[0].descricao).toBe('Achado sintético revisado pelo professor');
    if (failure !== 'none') {
      await expect(page.locator('p.text-red-500').last()).toBeVisible();
      await expect(save).toBeEnabled();
      await expect(page.locator('[data-completion]')).toHaveText('');
      expect(pdf).toBe(false);
      if (failure !== 'completion-ack') expect(completions).toHaveLength(0);
      if (failure.endsWith('-ack') && failure !== 'completion-ack') expect(confirmationDropped).toBe(true);
      injectFailure = false;
      await save.click();
    }
    await expect(page.locator('[data-completion]')).toHaveText(assessments[0].id);
    expect(assessments).toHaveLength(1);
    expect(frames.length).toBe(analysis[0].frames.length);
    expect(new Set(frames.map(f => f.frame_index)).size).toBe(frames.length);
    expect(new Set(frames.map(f => f.id)).size).toBe(frames.length);
    expect(completions).toHaveLength(failure === 'completion-ack' ? 2 : 1);
    await expect.poll(() => pdf).toBe(true);
    await page.getByRole('button', { name: 'Agora não', exact: true }).click();
    const prior = { posts: assessmentPosts, pdfs: pdfWrites, completions: completions.length, frames: frames.length };
    await save.click();
    await expect(page.getByText('Avaliação já salva.', { exact: true })).toBeVisible();
    await expect(save).toBeEnabled();
    expect({ posts: assessmentPosts, pdfs: pdfWrites, completions: completions.length, frames: frames.length }).toEqual(prior);
    if (failure === 'none') {
      await page.getByPlaceholder('Descrição da compensação').first().fill('Achado sintético efetivamente alterado');
      await save.click();
      await expect.poll(() => assessments.length).toBe(2);
      expect(assessments[1].id).not.toBe(assessments[0].id);
      await expect(page.locator('[data-completion]')).toHaveText(assessments[1].id);
      await expect.poll(() => pdfWrites).toBe(2);
      expect(assessments[0].assessment_json.vistas[0].compensacoes[0].descricao).toBe('Achado sintético revisado pelo professor');
    }
    expect(unexpected).toEqual([]);
  });
}
