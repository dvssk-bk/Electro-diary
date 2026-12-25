import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { DisciplineProvider } from './context/DisciplineContext'
import { EffectsProvider } from './context/EffectsContext'
import { NotificationsProvider } from './context/NotificationsContext'
import { ToastProvider } from './context/ToastContext'
import { StudentAuthPage } from './pages/StudentAuthPage'
import { AdminLoginPage } from './pages/AdminLoginPage'
import { StudentJournalPage } from './pages/StudentJournalPage'
import { StudentAssignmentsPage } from './pages/StudentAssignmentsPage'
import { StudentExtraPage } from './pages/StudentExtraPage'
import { StudentProfilePage } from './pages/StudentProfilePage'
import { StudentPublicProfilePage } from './pages/StudentPublicProfilePage'
import { AdminJournalPage } from './pages/AdminJournalPage'
import { AdminAssignmentsPage } from './pages/AdminAssignmentsPage'
import { AdminExtraPage } from './pages/AdminExtraPage'
import { AdminGroupsPage } from './pages/AdminGroupsPage'
import { TeacherProfilePage } from './pages/TeacherProfilePage'
import { StickerPlaygroundPage } from './pages/StickerPlaygroundPage'
import { SeasonalDecor } from './components/SeasonalDecor'
import { BirthdayDecor } from './components/BirthdayDecor'
import { Loader2 } from 'lucide-react'

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { profile, loading } = useAuth()
  if (loading) {
    return (
      <div className="app-loading">
        <Loader2 className="spin" size={30} />
        <span>Открываем дневник…</span>
      </div>
    )
  }
  if (!profile) return <Navigate to="/" replace />
  return <>{children}</>
}

function RequireRole({ role, children }: { role: 'student' | 'admin'; children: React.ReactNode }) {
  const { profile, loading } = useAuth()
  if (loading) {
    return (
      <div className="app-loading">
        <Loader2 className="spin" size={30} />
        <span>Открываем дневник…</span>
      </div>
    )
  }
  if (!profile) {
    return <Navigate to={role === 'admin' ? '/admin' : '/'} replace />
  }
  if (role === 'student' && profile.role !== 'student') {
    return <Navigate to="/admin/journal" replace />
  }
  if (role === 'admin' && profile.role !== 'admin') {
    return <Navigate to="/admin" replace />
  }
  return <>{children}</>
}

export default function App() {
  return (
    <EffectsProvider>
      <AuthProvider>
        <ToastProvider>
          <DisciplineProvider>
            <NotificationsProvider>
              <SeasonalDecor />
              <BirthdayDecor />
            <Routes>
          <Route path="/" element={<StudentAuthPage />} />
          <Route
            path="/journal"
            element={
              <RequireRole role="student">
                <StudentJournalPage />
              </RequireRole>
            }
          />
          <Route
            path="/assignments"
            element={
              <RequireRole role="student">
                <StudentAssignmentsPage />
              </RequireRole>
            }
          />
          <Route
            path="/extra"
            element={
              <RequireRole role="student">
                <StudentExtraPage />
              </RequireRole>
            }
          />
          <Route
            path="/profile"
            element={
              <RequireRole role="student">
                <StudentProfilePage />
              </RequireRole>
            }
          />
          <Route
            path="/student/:studentId"
            element={
              <RequireAuth>
                <StudentPublicProfilePage />
              </RequireAuth>
            }
          />
          <Route path="/admin" element={<AdminLoginPage />} />
          <Route
            path="/admin/journal"
            element={
              <RequireRole role="admin">
                <AdminJournalPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/assignments"
            element={
              <RequireRole role="admin">
                <AdminAssignmentsPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/extra"
            element={
              <RequireRole role="admin">
                <AdminExtraPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/groups"
            element={
              <RequireRole role="admin">
                <AdminGroupsPage />
              </RequireRole>
            }
          />
          <Route
            path="/admin/profile"
            element={
              <RequireRole role="admin">
                <TeacherProfilePage self />
              </RequireRole>
            }
          />
          <Route
            path="/teacher/:teacherId"
            element={
              <RequireAuth>
                <TeacherProfilePage />
              </RequireAuth>
            }
          />
          <Route path="/reactions" element={<StickerPlaygroundPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </NotificationsProvider>
        </DisciplineProvider>
      </ToastProvider>
      </AuthProvider>
    </EffectsProvider>
  )
}
