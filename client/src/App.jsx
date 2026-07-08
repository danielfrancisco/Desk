import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./auth.jsx";
import { useT } from "./settings.jsx";
import Layout from "./components/Layout.jsx";
import Landing from "./pages/Landing.jsx";
import Login from "./pages/Login.jsx";
import ResetPassword from "./pages/ResetPassword.jsx";
import Subscribe from "./pages/Subscribe.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Profile from "./pages/Profile.jsx";
import Admin from "./pages/Admin.jsx";
import ActivityLog from "./pages/ActivityLog.jsx";
import Course from "./pages/Course.jsx";
import Assignment from "./pages/Assignment.jsx";
import FileDownload from "./pages/FileDownload.jsx";
import MeetingJoin from "./pages/MeetingJoin.jsx";

// Visitors see the landing page at "/", logged-in users without an active
// subscription hit the paywall, subscribers get the app.
function Gate() {
  const { user, loading } = useAuth();
  const t = useT();
  const location = useLocation();
  if (loading) return <p style={{ padding: "2rem" }}>{t("loading")}</p>;
  if (!user) {
    return location.pathname === "/" ? <Landing /> : <Navigate to="/login" replace />;
  }
  if (!user.subscription_active) return <Navigate to="/subscribe" replace />;
  return <Layout />;
}

// Admins manage school appearance; students and teachers get their courses.
function Home() {
  const { user } = useAuth();
  return user.role === "admin" ? <Admin /> : <Dashboard />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/reset" element={<ResetPassword />} />
      <Route path="/subscribe" element={<Subscribe />} />
      <Route path="/" element={<Gate />}>
        <Route index element={<Home />} />
        <Route path="activity" element={<ActivityLog />} />
        <Route path="me" element={<Profile />} />
        <Route path="courses/:courseId" element={<Course />} />
        <Route path="assignments/:assignmentId" element={<Assignment />} />
        <Route path="files/:fileId" element={<FileDownload />} />
        <Route path="meetings/:meetingId" element={<MeetingJoin />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
