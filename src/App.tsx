import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import StudentHome from './pages/student/StudentHome';
import LessonPage from './pages/student/LessonPage';
import MySubmissions from './pages/student/MySubmissions';
import InstructorDashboard from './pages/instructor/InstructorDashboard';
import SubmissionsReview from './pages/instructor/SubmissionsReview';
import TelemetryMonitor from './pages/instructor/TelemetryMonitor';
import CurriculumManager from './pages/instructor/CurriculumManager';
import GroupsManager from './pages/instructor/GroupsManager';
import ClassActivity from './pages/instructor/ClassActivity';
import SetupGuide from './pages/SetupGuide';
import AccountPage from './pages/AccountPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import type { ReactElement } from 'react';
import type { Role } from './types/db';

function Guard({ role, children }: { role?: Role; children: ReactElement }) {
  const { profile, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="p-10 text-slate-400">Loading…</div>;
  if (!profile) return <Navigate to="/login" replace />;
  // Temporary password from the instructor: change it before anything else.
  if (profile.must_change_password && location.pathname !== '/account') return <Navigate to="/account" replace />;
  if (role && profile.role !== role) return <Navigate to={profile.role === 'instructor' ? '/instructor' : '/student'} replace />;
  return children;
}

export default function App() {
  const { profile } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Navigate to={profile ? (profile.role === 'instructor' ? '/instructor' : '/student') : '/login'} replace />} />
        <Route path="/student" element={<Guard role="student"><StudentHome /></Guard>} />
        <Route path="/student/submissions" element={<Guard role="student"><MySubmissions /></Guard>} />
        <Route path="/lesson/:lessonId" element={<Guard><LessonPage /></Guard>} />
        <Route path="/instructor" element={<Guard role="instructor"><InstructorDashboard /></Guard>} />
        <Route path="/instructor/submissions" element={<Guard role="instructor"><SubmissionsReview /></Guard>} />
        <Route path="/instructor/telemetry" element={<Guard role="instructor"><TelemetryMonitor /></Guard>} />
        <Route path="/instructor/curriculum" element={<Guard role="instructor"><CurriculumManager /></Guard>} />
        <Route path="/instructor/activity" element={<Guard role="instructor"><ClassActivity /></Guard>} />
        <Route path="/instructor/groups" element={<Guard role="instructor"><GroupsManager /></Guard>} />
        <Route path="/setup" element={<Guard><SetupGuide /></Guard>} />
        <Route path="/account" element={<Guard><AccountPage /></Guard>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
