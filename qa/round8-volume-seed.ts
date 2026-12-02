// One in-memory fixture shared by all real UI routes. No remote IO or real PII.
export function round8Seed(companyId: string, userId: string) {
  const studentId = 'student-mobile-1', cycleId = 'cycle-mobile-1';
  const stamp = '2026-11-09T12:00:00Z';
  const exercise = { exercise_id: '00000000-0000-4000-8000-000000000501', exercise_name: 'Remada QA R2', muscle_group: 'Dorsal', sets: '2', reps: '10', rest: '60s', rest_seconds: 60,
    weekly_ui_version: 'individual-weeks-v2', weekly_prescription: Array.from({length:6}, (_,i) => ({week:i+1, sets:i===1?5:2, reps:'10', rir:'3', rest_seconds:60, tempo:'2010', block:'base', instruction:'QA revisão R2 sem mudança clínica'})) };
  const plan = { cycle_name:'R2 QA', duration_weeks:6, workouts:[{name:'Treino A R2', exercises:[exercise]}] };
  const student = {id:studentId,company_id:companyId,user_id:userId,full_name:'Aluno sintético R2',status:'active',sales_stage:'active_onboarding',assigned_trainer_id:userId,created_at:stamp,email:'qa-r2@example.test',country_code:'BR',gender:'male',has_app_access:true};
  const enrollment = {id:'enroll-1',student_id:studentId,company_id:companyId,status:'active',start_date:'2026-11-02',end_date:'2026-12-13',training_start_date:'2026-11-02',plan_id:'plan-standard',trainer_id:userId,created_at:stamp,plans:{id:'plan-standard',name:'Plano sintético',duration_days:42,duration_weeks:6,cycle_duration_days:42},students:student};
  const cycle = {id:cycleId,company_id:companyId,student_id:studentId,enrollment_id:enrollment.id,cycle_number:1,status:'active',start_date:'2026-11-02',end_date:'2026-12-13',duration_weeks:6,created_at:stamp,superseded_at:null,superseded_by_cycle_id:null,prescription_cleared_at:null,enrollments:enrollment};
  const workout = {id:'workout-mobile-1',company_id:companyId,cycle_id:cycleId,name:'Treino A R2',title:'Treino A R2',sort_order:0,day_of_week:1,exercises:[exercise],superseded_at:null,superseded_by_revision_id:null,student_profile_archive_event_id:null,updated_at:stamp,training_cycles:cycle};
  return {
    students:[student], enrollments:[enrollment], training_cycles:[cycle], workouts:[workout],
    student_anamneses:[{id:'anam-r2',student_id:studentId,company_id:companyId,objective:'forca',activity_level:'moderado',training_modality:'Musculação',days_per_week_strength:1,wants_strength:true,wants_running:false,session_duration_min:35,current_pain:false,sleep_quality:0,notes:'ANAMNESE-QA-R2',created_at:stamp,updated_at:stamp}],
    functional_assessments:[], intercycle_anamneses:[], leads:[],
    exercise_library:[{id:exercise.exercise_id,company_id:companyId,is_global:false,name:exercise.exercise_name,muscle_group:'Dorsal',categories:[],difficulty:'beginner',video_path:null}],
    muscle_groups:[{id:'dorsal-qa',name:'Dorsal'}],exercise_muscle_targets:[],
    workout_sessions:[{id:'session-r1',student_id:studentId,company_id:companyId,workout_id:workout.id,status:'completed',session_date:'2026-11-09',started_at:'2026-11-09T10:00:00Z',finished_at:'2026-11-09T10:02:00Z',duration_seconds:120,total_volume:200,total_sets_completed:2,duplicate_of_session_id:null,exercises_summary:[{exerciseId:exercise.exercise_id,name:exercise.exercise_name,muscleGroup:'Dorsal',sets:[{weight:10,reps:10},{weight:10,reps:10}]}],workouts:workout}],
    workout_logs:[],
    prescription_bundles:[{id:'studio-bundle-qa',company_id:companyId,student_id:studentId,training_cycle_id:cycleId,status:'draft',studio_strength_draft:true,modalities:['musculacao'],has_strength:true,created_at:stamp,studio_strength_snapshot:{start_date:cycle.start_date,end_date:cycle.end_date,bundle_id:null}}],
    ai_strength_plans:[{id:'studio-draft-qa',bundle_id:'studio-bundle-qa',company_id:companyId,student_id:studentId,training_cycle_id:cycleId,studio_draft_cycle_id:cycleId,created_at:stamp,updated_at:stamp,plan}], prescription_bundle_items:[],
  };
}
