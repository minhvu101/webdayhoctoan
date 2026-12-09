# Security Specification — Toán THPT Bình Long

## 1. Data Invariants
1. **Identity Integrity**: Every user profile (`/users/{userId}`) and private info (`/users/{userId}/private/info`) is owned exclusively by `request.auth.uid == userId`. Role (`teacher` | `student`) is immutable after creation (`incoming().role == existing().role`).
2. **PII Isolation**: User email is stored exclusively in `/users/{userId}/private/info` and readable only by owner or verified admin. Homeroom student records (containing `parentPhone`, `violations`, `notes`) are readable/writable only by the owning homeroom teacher (`get(/databases/$(database)/documents/homeroomClasses/$(classId)).data.teacherId == request.auth.uid`) or verified admin.
3. **Teacher Content Authority**: Only verified teachers (`get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'teacher'`) can create/delete questions, digital materials, exams, assignments, and homeroom classes.
4. **Student Submission Integrity**: Students can only create/read their own `examAttempts` (`studentId == request.auth.uid`), `materialCompletions` (`studentId == request.auth.uid`), and `submissions` (`studentId == request.auth.uid`). Students cannot alter `essayScores`, `totalScore`, `essayFeedback`, or change `status` to `'graded'` on essay submissions once created (only the assignment's teacher or admin can grade).
5. **Temporal & Path Integrity**: All document IDs match `^[a-zA-Z0-9_\-]+$` with length <= 128. All `createdAt` / `updatedAt` timestamps match `request.time`.

## 2. "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. Unauthenticated write to `/questions/q_1` (`request.auth == null`).
2. Student attempting to create a question in `/questions/q_2` (fails `isTeacher()`).
3. Student attempting to update `/users/{uid}` with `{"role": "teacher"}` (fails `incoming().role == existing().role`).
4. Shadow update on `/users/{uid}` adding extra ghost field `{"isAdmin": true}` (fails `hasOnly()`).
5. Non-owner reading `/users/{otherUid}/private/info` (PII leak blocked).
6. Student reading `/homeroomClasses/cls_1/students/st_1` (contains `parentPhone` PII, fails homeroom teacher check).
7. Teacher A modifying Teacher B's homeroom student `/homeroomClasses/cls_B/students/st_1` (fails parent class `teacherId == request.auth.uid`).
8. Student creating `/examAttempts/att_1` with spoofed `studentId: "other_student"` (fails `incoming().studentId == request.auth.uid`).
9. Student listing `/examAttempts` without `where('studentId', '==', uid)` (fails `allow list: if resource.data.studentId == request.auth.uid || isTeacher()`).
10. Student updating their own `/assignments/a1/submissions/{uid}` to set `essayScores` or `status: 'graded'` (fails student update key guard).
11. Resource poisoning with oversized 2KB document ID or 50KB `title` string (fails `isValidId` and `.size()` limits).
12. Email spoofing with `email_verified: false` claiming admin email (fails `request.auth.token.email_verified == true`).
13. Teacher A reading, listing, or modifying Teacher B's `/gradebookClasses/{classId}` or `/gradebookClasses/{classId}/students/{studentId}` (fails `teacherId == request.auth.uid`).
14. Student creating `/gradebookClasses/{classId}` or writing out-of-range score `11.5` in `/gradebookClasses/{classId}/students/{studentId}` (fails `isTeacher()` and `isValidGradebookScore()`).

