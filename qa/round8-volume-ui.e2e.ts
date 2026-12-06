import {writeFileSync} from 'node:fs';
import { test, expect } from '@playwright/test';
test.setTimeout(180_000);
test.use({actionTimeout:8_000});
test('one seed: profile Studio editor BNITO context and Portal, prescribed 5 vs performed 2', async ({page,baseURL}, info) => {
  await page.clock.setFixedTime(new Date('2026-11-09T15:00:00Z'));
  await page.setViewportSize({width:1440,height:1000});
  const failures: string[] = [];
  const unexpectedNetwork: string[] = [];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===new URL(baseURL!).origin) return route.continue();
    if(url.hostname==='fonts.googleapis.com') return route.fulfill({body:'',contentType:'text/css'});
    unexpectedNetwork.push(url.origin+url.pathname);
    return route.abort('blockedbyclient');
  });
  const evidence: Record<string, unknown> = {};
  let seedIdentity = '';
  const snapshots: unknown[] = [];
  const open = async (route:string, role='trainer') => {
    await page.goto('/qa/round8-volume-fixture.html?strengthDraft=1&role='+role+'&route='+encodeURIComponent(route));
    await page.waitForFunction(()=>Boolean((window as any).__teacherMobileFixture));
    await expect(page.getByText('Carregando fixture...', {exact:true})).toHaveCount(0);
  };
  const step = async (name:string, action:()=>Promise<void>) => {
    try { await action(); } catch(e) {failures.push(name+': '+String(e));}
    evidence[name] = await page.locator('body').innerText();
    const snapshot = await page.evaluate(()=> {
      const fixture=(window as any).__teacherMobileFixture;
      const r=fixture.getSeed();
      return {company:r.students[0].company_id, student:r.students[0].id, cycle:r.training_cycles[0].id,
        workout:r.workouts[0].id, updated_at:r.workouts[0].updated_at, exercises:r.workouts[0].exercises,
        anamnesis:r.student_anamneses[0], performed:r.workout_sessions[0].total_sets_completed};
    });
    if (!seedIdentity) seedIdentity=JSON.stringify(snapshot);
    expect(JSON.stringify(snapshot)).toBe(seedIdentity);
    snapshots.push({surface:name,...snapshot});
    expect(await page.evaluate(()=>(window as any).__teacherMobileFixture.getWrites())).toEqual([]);
    evidence[name+'-blocked-io']=await page.evaluate(()=>(window as any).__settVisualNetwork.blockedRequests);
    // The entry barrier may refuse application telemetry. It returns 503 locally;
    // no such request reaches the network or a hosted backend.
    await page.screenshot({path:info.outputPath(name+'.png'),fullPage:true,animations:'disabled'});
  };
  await step('profile',async()=>{
    await open('/trainer/students/student-mobile-1?tab=analytics');
    await expect(page.getByText(/Aluno sintético R2/i).first()).toBeVisible();
    await page.locator('summary').filter({hasText:'Volume semanal prescrito'}).first().click();
    await expect(page.getByText('5 séries',{exact:true}).first()).toBeVisible();
  });
  await step('profile-realized-anamnesis',async()=>{
    await open('/trainer/students/student-mobile-1?tab=analytics');
    await expect(page.getByText('2 séries',{exact:true}).first()).toBeVisible();
  });
  await step('profile-anamnesis',async()=>{
    await open('/trainer/students/student-mobile-1?tab=evaluations');
    await page.getByRole('button',{name:'ANAMNESE',exact:true}).click();
    await expect(page.getByText(/^Objetivo principal$/i)).toBeVisible();
    await expect(page.getByText('forca',{exact:true}).first()).toBeVisible();
    await expect(page.getByText('35',{exact:true}).first()).toBeVisible();
    await expect(page.getByText('0',{exact:true}).first()).toBeVisible();
  });
  await step('studio',async()=>{
    await open('/trainer/studio');
    await expect(page.getByText('Anamnese respondida pelo aluno',{exact:true})).toBeVisible();
    await expect(page.getByText('forca',{exact:true}).first()).toBeVisible();
    await page.getByRole('button',{name:'3. Prescrição',exact:true}).click();
    await page.getByRole('button',{name:'Revisar rascunho · ciclo 1',exact:true}).click();
    await expect(page.getByText(/Remada QA R2/).first()).toBeVisible();
    await expect(page.getByText(/5.*10.*Cadência/).first()).toBeVisible();
  });
  await step('editor',async()=>{
    await open('/trainer/workout/cycle-mobile-1');
    await expect(page.locator('input[value="Treino A R2"]')).toBeVisible();
    const combo=page.getByRole('combobox',{name:'Semana da prescrição'});
    await combo.click();
    await page.getByRole('option',{name:'Semana 2',exact:true}).click();
    await expect(page.getByText('5',{exact:true}).last()).toBeVisible();
    await page.getByRole('button',{name:'Pré-cadastro',exact:true}).click();
    await expect(page.getByLabel('Anamnese completa do aluno')).toContainText(/Força|forca/);
    await expect(page.getByLabel('Anamnese completa do aluno')).toContainText('35');
    await page.keyboard.press('Escape');
  });
  await step('chat-context',async()=>{
    await page.getByRole('button',{name:'Auditar treino',exact:true}).click();
    const capture=()=>page.evaluate(()=> (window as any).__teacherMobileFixture.getInvokeEvidence().filter((v:any)=>v.name==='ai-bnito-coach'));
    await expect.poll(async()=> (await capture()).length).toBe(1);
    const body=(await capture())[0].options.body;
    expect(body.volume_summary).toEqual({Dorsal:5});
    expect(body.page_context.cycle_info.student_id).toBe('student-mobile-1');
    expect(body.workouts[0].exercises[0].weekly_prescription[1].sets).toBe(5);
    expect(body.cycle_id).toBe('cycle-mobile-1');
    evidence['captured-context']=body;
  });
  await step('portal',async()=>{
    await open('/aluno','student');
    await expect(page.getByRole('navigation',{name:'Navegação do aluno'})).toBeVisible();
    await page.getByRole('navigation',{name:'Navegação do aluno'}).getByRole('button',{name:'Treino',exact:true}).click();
    await expect(page.getByText(/Remada QA R2/).first()).toBeVisible();
    await expect(page.getByText(/5\s*[×x]\s*10/).first()).toBeVisible();
  });
  await step('portal-realized',async()=>{
    await page.getByRole('navigation',{name:'Navegação do aluno'}).getByRole('button',{name:'Início',exact:true}).click();
    await page.getByRole('button',{name:/Estatísticas/}).click();
    await expect(page.getByText('2 séries',{exact:true}).first()).toBeVisible();
  });
  expect(unexpectedNetwork).toEqual([]);
  evidence.sharedSnapshots=snapshots;
  evidence.failures=failures;
  writeFileSync(info.outputPath('evidence.json'), JSON.stringify(evidence,null,2));
  await info.attach('cross-surface-evidence',{body:JSON.stringify(evidence,null,2),contentType:'application/json'});
  expect(failures).toEqual([]);
});
