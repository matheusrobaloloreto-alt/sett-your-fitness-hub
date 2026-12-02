import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import VideoAssessment from '../src/components/VideoAssessment';
import '../src/index.css';
function Fixture() {
  const [completed, setCompleted] = useState('');
  return <main><Toaster /><output data-completion>{completed}</output><VideoAssessment
    studentId="00000000-0000-4000-8000-000000000101"
    companyId="00000000-0000-4000-8000-000000000104"
    onComplete={id => setCompleted(id)} /></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
