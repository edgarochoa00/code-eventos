"use client";

import { AccountInvitationButton } from "@/components/account-invitation-button";

import { ArrowLeft, Lock, Pencil, ScanSearch, Trash2, UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { useProjectRouteIds } from "@/lib/route-params";
import { useAgendaClock } from "@/components/judging-agenda";
import { EvaluationForm } from "@/components/evaluation-form";
import { getCategoryCriteria, getPhaseDetails, getPhaseLabel } from "@/lib/event-config";
import { scheduleLabel, scheduleStatus } from "@/lib/judging-agenda";
import { MatchList, NotEnoughData, SimilarityBadge, SubmissionBadges } from "@/components/project-bits";
import { ProjectRegistration } from "@/components/project-registration";
import { ProjectForm } from "@/components/project-form";
import { ProjectTeamEditor } from "@/components/project-team-editor";
import { ProjectLogo } from "@/components/project-logo";
import { SubmissionEditor, SubmissionView } from "@/components/submission";
import { TeamResults } from "@/components/team-results";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Modal,
  SectionTitle,
  Select,
  Spinner,
  Tabs,
  firestoreErrorMessage,
  useToast,
} from "@/components/ui";
import { useAccess } from "@/lib/access";
import { useAuth } from "@/lib/auth";
import {
  deleteEvaluation,
  deleteProject,
  evaluationId,
  evaluationsCol,
  eventRef,
  projectRef,
  saveEvaluation,
  saveProjectCategory,
  saveSubmission,
  updateProjectInfo,
} from "@/lib/data";
import { useCollection, useDocument, useFingerprints } from "@/lib/hooks";
import { analysisState, findMatches } from "@/lib/similarity";
import { query, where } from "firebase/firestore";
import {
  PHASES,
  type EvaluationDoc,
  type EventDoc,
  type EventRole,
  type Phase,
  type ProjectDoc,
} from "@/lib/types";
import {
  categoryChangeLockReason,
  displayEmail,
  effectiveEvaluationTotal,
  eventCategories,
  isProjectAssignedToJudge,
  normalizeEmail,
  rolesInEvent,
} from "@/lib/utils";

type Tab = "info" | Phase | "evaluate" | "originality" | "scores";

export function ProjectView() {
  const { id, pid } = useProjectRouteIds();
  if (!id || !pid) return <Spinner />;
  return <ProjectViewInner id={id} pid={pid} />;
}

function ProjectViewInner({ id, pid }: { id: string; pid: string }) {
  const { user } = useAuth();
  const access = useAccess();
  const event = useDocument<EventDoc>(eventRef(id), `event:${id}`);
  const project = useDocument<ProjectDoc>(projectRef(id, pid), `project:${id}:${pid}`);

  if (event.loading || project.loading || access.loading) return <Spinner />;
  if (!event.data || !project.data) {
    return (
      <EmptyState
        icon={<Lock className="size-5" />}
        title="No disponible"
        text={
          project.error === "permission-denied"
            ? "Solo los integrantes, evaluadores y organizadores pueden ver este proyecto."
            : "Este proyecto no existe."
        }
        action={
          <Link href={`/eventos/${id}`} className="font-mono text-xs underline">
            Volver al evento
          </Link>
        }
      />
    );
  }

  const email = normalizeEmail(user?.email ?? "");
  const roles = rolesInEvent(event.data, email, access.isAdmin);
  const isMember = project.data.memberEmails.includes(email);
  return <ProjectBody key={`${id}:${pid}:${user?.uid}`} event={event.data} project={project.data} roles={roles} isMember={isMember} />;
}

function ProjectBody({
  event,
  project,
  roles,
  isMember,
}: {
  event: EventDoc;
  project: ProjectDoc;
  roles: EventRole[];
  isMember: boolean;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const phases = PHASES.filter((p) => event.phases[p]);
  const isOrganizer = roles.includes("organizer");
  // Nadie califica un proyecto del que forma parte
  const isJudge = roles.includes("judge") && !isMember;
  const assigned = isJudge && isProjectAssignedToJudge(event, project, user?.email ?? "");
  const judgeSchedule = isJudge ? event.judgeAssignments?.[normalizeEmail(user?.email ?? "")]?.schedule : undefined;
  const slot = judgeSchedule?.[project.id];
  const now = useAgendaClock(judgeSchedule, isJudge);
  const canParticipate = isMember && roles.includes("student");
  const showTeamResults = canParticipate && event.resultsPublished && !project.registrationPending;
  const isLeader = Boolean(user?.uid) && user?.uid === project.leaderId;
  // Quién ve el análisis de originalidad: únicamente organizadores y administradores
  const seeOriginality = isOrganizer;
  const firstPhase = phases.find((p) => project[p]) ?? phases[0];
  const defaultTab = isJudge ? "evaluate" : isMember && !isOrganizer ? (firstPhase ?? "info") : "info";
  const [requestedTab, setTab] = useState<Tab>(canParticipate && searchParams.get("tab") === "calificaciones" ? "scores" : defaultTab);
  const tab = requestedTab === "scores" && !isOrganizer && !showTeamResults ? defaultTab : requestedTab;
  const [editingInfo, setEditingInfo] = useState(false);
  const [editingCategory, setEditingCategory] = useState(false);
  const [editingTeam, setEditingTeam] = useState(false);
  const [editingPhase, setEditingPhase] = useState<Phase | null>(null);
  const [evalPhase, setEvalPhase] = useState<Phase>(firstPhase ?? "prototype");
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [evalToDelete, setEvalToDelete] = useState<EvaluationDoc | null>(null);
  const [deletingEval, setDeletingEval] = useState(false);
  const turn = now === null ? null : scheduleStatus(slot, now);
  let evaluationLockReason;
  if (!assigned) evaluationLockReason = "Este proyecto no está asignado a tu evaluación. Puedes revisarlo.";
  else if (event.resultsPublished) evaluationLockReason = "Los resultados están publicados. Tus calificaciones ya no se pueden cambiar.";
  else if (event.accessVersion !== 1) evaluationLockReason = "El superadmin debe actualizar los permisos de este evento antes de habilitar la evaluación.";
  else if (!event.phases[evalPhase]) evaluationLockReason = "Esta etapa no está habilitada.";
  else if (turn === null) evaluationLockReason = "Comprobando la hora del turno.";
  else if (turn === "unscheduled") evaluationLockReason = "El organizador aún no programa tu turno para este proyecto.";
  else if (turn === "upcoming") evaluationLockReason = "Tu turno todavía no comienza. Podrás enviar la calificación a la hora indicada.";
  else if (turn === "overdue") evaluationLockReason = "Tu turno terminó. Pide al organizador que programe otro horario.";


  const categoryLockReason = categoryChangeLockReason(event, project);
  const canChangeCategory = isOrganizer && !categoryLockReason;
  const canEditTeam = isOrganizer && event.accessVersion === 1 && !event.resultsPublished && !project.registrationPending;
  const canEditInfo = canParticipate && !event.resultsPublished && (event.registrationOpen || phases.some((p) => event.submissions[p]));
  const canDeleteProject = event.accessVersion === 1 && !event.resultsPublished && (isOrganizer || (canParticipate && isLeader && event.registrationOpen));

  // Evaluaciones: el juez ve las suyas, el organizador todas las del proyecto
  const evalQuery = isOrganizer
    ? query(evaluationsCol(event.id), where("projectId", "==", project.id))
    : isJudge && user
      ? query(evaluationsCol(event.id), where("judgeId", "==", user.uid), where("projectId", "==", project.id))
      : null;
  const evaluations = useCollection<EvaluationDoc>(evalQuery, `evals:${event.id}:${project.id}:${isOrganizer}:${isJudge}`);

  const fingerprints = useFingerprints(seeOriginality);
  const { matches, state } = useMemo(() => {
    const fp = fingerprints.data.find((f) => f.projectId === project.id);
    const s = analysisState(fp);
    return { state: s, matches: fp && s === "ready" ? findMatches(fp, fingerprints.data) : [] };
  }, [fingerprints.data, project.id]);

  const leader = project.members.find((m) => m.email === project.leaderEmail) ?? { name: "", email: project.leaderEmail };

  const tabs: { id: Tab; label: string }[] = [
    { id: "info", label: "Información" },
    ...phases.map((p) => ({ id: p as Tab, label: getPhaseLabel(event, p) })),
    ...(isJudge ? [{ id: "evaluate" as Tab, label: "Evaluar" }] : []),
    ...(seeOriginality ? [{ id: "originality" as Tab, label: "Originalidad" }] : []),
    ...(isOrganizer || showTeamResults ? [{ id: "scores" as Tab, label: "Calificaciones" }] : []),
  ];

  if (project.registrationPending && canParticipate && isLeader) {
    return <ProjectRegistration key={project.id} event={event} project={project} />;
  }

  return (
    <div className="space-y-6">
      <Link href={`/eventos/${event.id}`} className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs text-muted wrap-anywhere hover:text-ink">
        <ArrowLeft className="size-3.5 shrink-0" /> {event.name}
      </Link>
      {isMember && !canParticipate && <p className="rounded-2xl bg-amber-50 p-5 text-sm text-amber-900">Tu correo figura en este equipo y también tiene un rol de administración o evaluador. Puedes consultar el proyecto, pero ese rol impide editarlo o entregar archivos como integrante. La administración debe corregir la incompatibilidad.</p>}

      <section className="ui-panel min-w-0 rounded-3xl p-4 sm:p-8">
        <ProjectLogo project={project} canEdit={canEditInfo && isLeader && !project.registrationPending} />
        <div className="flex flex-wrap items-center gap-1.5">
          {project.category && <Badge tone="dark">{project.category}</Badge>}
          <SubmissionBadges project={project} event={event} />
          {isOrganizer && seeOriginality && !fingerprints.loading && <SimilarityBadge match={matches[0]} state={state} />}
        </div>
        <h1 className="mt-3 font-display text-2xl font-bold leading-tight wrap-anywhere sm:mt-4 sm:text-4xl">{project.title || "Registro pendiente del líder"}</h1>
        <p className="mt-2 text-sm font-medium wrap-anywhere">{project.stand ? `Stand: ${project.stand}` : "Sin stand asignado"}</p>
        {project.registrationPending && <p className="mt-2 text-sm text-muted">El alumno líder completará los datos del proyecto y registrará a sus integrantes al entrar.</p>}
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/75 wrap-anywhere">{project.summary}</p>
        <ul className="mt-5 flex flex-wrap gap-2">
          {project.members.map((m) => (
            <li key={m.email} className="flex min-w-0 max-w-full items-center gap-2 rounded-2xl bg-paper py-1.5 pl-1.5 pr-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-lime">
                <UserRound className="size-3.5" />
              </span>
              <span className="min-w-0 text-xs wrap-anywhere">
                {m.name || displayEmail(m.email)}
                {m.email === project.leaderEmail && <span className="font-mono text-[10px] text-muted"> · líder</span>}
              </span>
              {isOrganizer && project.registrationPending && m.email === project.leaderEmail && (
                <AccountInvitationButton scope={{ kind: "team", role: "leader", eventId: event.id, projectId: project.id }} email={m.email} />
              )}
              {((canParticipate && isLeader) || canEditTeam) && m.email !== project.leaderEmail && (
                <AccountInvitationButton scope={{ kind: "team", role: "member", eventId: event.id, projectId: project.id }} email={m.email} />
              )}
            </li>
          ))}
        </ul>
      </section>

      {canEditInfo && (!project.summary || !project.problem || !project.solution) && (
        <div className="rounded-2xl bg-lime p-4 text-sm">
          Tu equipo ya está registrado. Completa la información del proyecto para que los evaluadores puedan conocerlo.
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { setTab("info"); setEditingInfo(true); }}>Completar información</Button>
        </div>
      )}
      <Tabs tabs={tabs} value={tab} onChange={(t) => setTab(t)} />

      {tab === "info" && (
        <Card>
          {editingInfo && canEditInfo ? (
            <ProjectForm
              initial={project}
              leader={leader}
              maxTeamSize={event.maxTeamSize}
              categories={eventCategories(event)}
              categoryLocked={event.categoryLocked || event.judgingOpen || event.resultsPublished}
              submitLabel="Guardar"
              canManageMembers={isLeader && event.accessVersion === 1}
              onCancel={() => setEditingInfo(false)}
              onSubmit={async (input, original) => {
                if (!user) return;
                try {
                  const failedInvitations = await updateProjectInfo(event, original ?? project, input, user);
                  if (failedInvitations.length) toast(`Proyecto actualizado. Reintenta enviar acceso a ${failedInvitations.join(", ")} desde el proyecto.`, "error");
                  else toast("Proyecto actualizado.");
                  setEditingInfo(false);
                } catch (err) {
                  toast(firestoreErrorMessage(err), "error");
                }
              }}
            />
          ) : (
            <>
              <SectionTitle
                title="Información"
                action={
                  (canEditInfo || canChangeCategory || canEditTeam || canDeleteProject) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {canEditInfo && (
                        <Button variant="outline" size="sm" onClick={() => setEditingInfo(true)}>
                          <Pencil className="size-3.5" /> Editar
                        </Button>
                      )}
                      {canEditTeam && (
                        <Button variant="outline" size="sm" onClick={() => setEditingTeam(true)}>
                          <UserRound className="size-3.5" /> Editar equipo
                        </Button>
                      )}
                      {canChangeCategory && (
                        <Button variant="outline" size="sm" onClick={() => setEditingCategory(true)}>
                          <Pencil className="size-3.5" /> Cambiar categoría
                        </Button>
                      )}
                      {canDeleteProject && (
                        <Button variant="ghost" size="sm" className="text-red-600 hover:bg-red-50" onClick={() => setConfirmDeleteProject(true)}>
                          <Trash2 className="size-3.5" /> Eliminar
                        </Button>
                      )}
                    </div>
                  )
                }
              />
              <dl className="space-y-5">
                {isOrganizer && (
                  <div>
                    <InfoBlock label="Categoría" text={project.category || "Pendiente de registro"} />
                    {categoryLockReason && <p className="mt-1 text-xs text-muted">{categoryLockReason}</p>}
                  </div>
                )}
                <InfoBlock label="Problema" text={project.problem} />
                <InfoBlock label="Solución" text={project.solution} />
                {(project.advisors || isOrganizer) && <InfoBlock label="Asesores" text={project.advisors || "Sin asesores registrados"} />}
                {project.technologies.length > 0 && (
                  <div>
                    <dt className="font-mono text-[11px] text-muted">Tecnologías</dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {project.technologies.map((t) => (
                        <Badge key={t}>{t}</Badge>
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
            </>
          )}
        </Card>
      )}

      {phases.map(
        (phase) => {
          const label = getPhaseLabel(event, phase);
          const generic = label.toLowerCase() === "entrega";
          const title = generic ? "Entrega" : `Entrega: ${label}`;
          return (
            tab === phase && (
              <Card key={phase}>
                {canParticipate && !event.resultsPublished && event.submissions[phase] && (editingPhase === phase || !project[phase]) ? (
                  <>
                    <SectionTitle title={title} />
                    <SubmissionEditor
                      eventId={event.id}
                      projectId={project.id}
                      phase={phase}
                      label={label}
                      instructions={getPhaseDetails(event, phase).description}
                      initial={project[phase]}
                      userEmail={normalizeEmail(user?.email ?? "")}
                      onCancel={project[phase] ? () => setEditingPhase(null) : undefined}
                      onSave={async (submission) => {
                        await saveSubmission(event, project, phase, submission);
                        toast(generic ? "Entrega guardada." : `Entrega guardada: ${label}.`);
                        setEditingPhase(null);
                      }}
                    />
                  </>
                ) : (
                  <>
                    <SectionTitle
                      title={title}
                      subtitle={getPhaseDetails(event, phase).description}
                      action={
                        canParticipate && !event.resultsPublished &&
                        project[phase] &&
                        event.submissions[phase] && (
                          <Button variant="outline" size="sm" onClick={() => setEditingPhase(phase)}>
                            <Pencil className="size-3.5" /> Editar
                          </Button>
                        )
                      }
                    />
                    {isMember && !event.submissions[phase] && !project[phase] && (
                      <p className="mb-4 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2.5 font-mono text-[11px] text-amber-800">
                        <Lock className="size-3.5" /> {generic ? "La recepción de entregas está cerrada." : `La recepción de esta entrega está cerrada: ${label}.`}
                      </p>
                    )}
                    <SubmissionView submission={project[phase]} label={label} />
                  </>
                )}
              </Card>
            )
          );
        },
      )}

      {tab === "evaluate" && isJudge && user && (
        <Card>
          <SectionTitle title="Tu calificación" subtitle={`Rúbrica de ${project.category}: criterios definidos por el organizador para esta categoría.`} />
          {phases.length > 1 && (
            <div className="mb-5">
              <Tabs tabs={phases.map((p) => ({ id: p, label: getPhaseLabel(event, p) }))} value={evalPhase} onChange={setEvalPhase} />
            </div>
          )}
          {evaluations.loading ? (
            <Spinner />
          ) : (
            <>
              {!project[evalPhase] && (
                <p className="mb-4 rounded-xl bg-paper px-3 py-2.5 font-mono text-[11px] text-muted">
                  El equipo aún no ha enviado esta entrega: {getPhaseLabel(event, evalPhase)}. Puedes calificar si la presentaron en vivo.
                </p>
              )}
              <p className="mb-4 rounded-xl bg-paper p-3 text-sm font-medium">Tu horario: {scheduleLabel(slot)}</p>
              <EvaluationForm
                key={`${evalPhase}:${project.category}:${evaluations.data.find(e => e.id === evaluationId(user.uid, project.id, evalPhase))?.id ?? "new"}:${JSON.stringify(getCategoryCriteria(event, project.category))}`}
                criteria={getCategoryCriteria(event, project.category)}
                locked={Boolean(evaluationLockReason)}
                lockReason={evaluationLockReason}
                initial={evaluations.data.find((e) => e.id === evaluationId(user.uid, project.id, evalPhase)) ?? null}
                onSave={async (scores, comment) => {
                  try {
                    await saveEvaluation(event, project, evalPhase, user, scores, comment);
                    toast("Calificación enviada. Ya no se puede modificar.");
                  } catch (err) {
                    toast(firestoreErrorMessage(err), "error");
                    throw err;
                  }
                }}
              />
            </>
          )}
        </Card>
      )}

      {tab === "originality" && seeOriginality && (
        <Card>
          <SectionTitle
            title="Análisis de originalidad"
            subtitle="Comparado contra todos los proyectos registrados en la plataforma, de cualquier evento y año. Visible solo para organizadores y administradores."
            action={
              <Button variant="outline" size="sm" onClick={fingerprints.reload} loading={fingerprints.loading}>
                <ScanSearch className="size-3.5" /> Volver a analizar
              </Button>
            }
          />
          {fingerprints.loading ? (
            <Spinner label="Comparando" />
          ) : state !== "ready" ? (
            <NotEnoughData state={state} />
          ) : (
            <MatchList matches={matches.slice(0, 8)} currentEventId={event.id} anonymous={false} />
          )}
          <p className="mt-5 font-mono text-[10px] leading-relaxed text-muted">
            El porcentaje es una señal, no un veredicto. Combina frases y vocabulario en común, enlaces compartidos
            (repositorio, video, Drive) y archivos idénticos. Revisa el caso antes de tomar una decisión.
          </p>
        </Card>
      )}

      {tab === "scores" && isOrganizer && (
        <Card>
          <SectionTitle
            title="Calificaciones de evaluadores"
            subtitle={
              event.resultsPublished
                ? "Los resultados ya se publicaron: las calificaciones no se pueden descartar."
                : "Solo los organizadores ven quién calificó qué."
            }
          />
          {evaluations.data.length ? (
            <div className="space-y-3">
              {evaluations.data.map((e) => {
                const currentTotal = effectiveEvaluationTotal(getCategoryCriteria(event, project.category), e);
                return (
                  <div key={e.id} className="rounded-2xl bg-paper p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">{e.judgeName || displayEmail(e.judgeEmail)}</p>
                        <p className="font-mono text-[10px] text-muted">{getPhaseLabel(event, e.phase)}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <p className="font-display text-2xl font-bold tabular-nums">{currentTotal.toFixed(1)}</p>
                        {!event.resultsPublished && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Descartar calificación de ${e.judgeName || displayEmail(e.judgeEmail)}`}
                            onClick={() => setEvalToDelete(e)}
                          >
                            <Trash2 className="size-4 text-muted hover:text-red-600" />
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {getCategoryCriteria(event, project.category).map((c) => (
                        <Badge key={c.id}>
                          {c.name}: {e.scores[c.id] ?? "—"}
                        </Badge>
                      ))}
                    </div>
                    {e.comment && <p className="mt-3 text-sm leading-relaxed text-ink/75">“{e.comment}”</p>}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="font-mono text-xs text-muted">Ningún evaluador ha calificado este proyecto.</p>
          )}
        </Card>
      )}

      {tab === "scores" && showTeamResults && user && <TeamResults event={event} projectId={project.id} user={user} />}

      <Modal open={editingTeam} onClose={() => setEditingTeam(false)} title="Editar equipo">
        {editingTeam && <ProjectTeamEditor event={event} project={project} onClose={() => setEditingTeam(false)} />}
      </Modal>

      <Modal open={editingCategory} onClose={() => setEditingCategory(false)} title="Cambiar categoría">
        {editingCategory && <CategoryEditor event={event} project={project} onClose={() => setEditingCategory(false)} />}
      </Modal>

      <Modal open={confirmDeleteProject} onClose={() => setConfirmDeleteProject(false)} title="¿Eliminar proyecto?">
        <p className="font-mono text-xs leading-relaxed text-muted">
          Se eliminará el proyecto «{project.title}» y sus entregas. También se eliminarán el perfil y la cuenta de acceso de los alumnos que no participen ni tengan permisos en otros eventos. Para volver deberán registrarse de nuevo. Esta acción no se puede deshacer.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDeleteProject(false)}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            loading={deletingProject}
            onClick={async () => {
              setDeletingProject(true);
              try {
                await deleteProject(event.id, project);
                toast("Proyecto eliminado.");
                router.push(`/eventos/${event.id}`);
              } catch (err) {
                toast(firestoreErrorMessage(err), "error");
                setDeletingProject(false);
              }
            }}
          >
            Eliminar proyecto
          </Button>
        </div>
      </Modal>

      <Modal open={!!evalToDelete} onClose={() => setEvalToDelete(null)} title="¿Descartar calificación?">
        {evalToDelete && (
          <>
            <p className="font-mono text-xs leading-relaxed text-muted">
              Se eliminará la calificación de {evalToDelete.judgeName || displayEmail(evalToDelete.judgeEmail)} en{" "}
              {getPhaseLabel(event, evalToDelete.phase)}. El evaluador podrá volver a calificar si la evaluación sigue abierta.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEvalToDelete(null)}>
                Cancelar
              </Button>
              <Button
                variant="danger"
                loading={deletingEval}
                onClick={async () => {
                  setDeletingEval(true);
                  try {
                    await deleteEvaluation(event.id, evalToDelete.id);
                    toast("Calificación descartada.");
                    setEvalToDelete(null);
                  } catch (err) {
                    toast(firestoreErrorMessage(err), "error");
                  } finally {
                    setDeletingEval(false);
                  }
                }}
              >
                Descartar
              </Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

function CategoryEditor({ event, project, onClose }: { event: EventDoc; project: ProjectDoc; onClose: () => void }) {
  const toast = useToast();
  const categories = eventCategories(event);
  const [category, setCategory] = useState(() => categories.includes(project.category) ? project.category : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const canSave = !saving && categories.includes(category) && category !== project.category;

  return (
    <form noValidate className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      if (!canSave) return;
      setSaving(true);
      setError("");
      try {
        await saveProjectCategory(event.id, project.id, category);
        toast("Categoría actualizada.");
        onClose();
      } catch (err) {
        setError(firestoreErrorMessage(err));
      } finally {
        setSaving(false);
      }
    }}>
      <Field label="Categoría del proyecto" htmlFor="project-category" hint="La categoría determina la rúbrica y puede afectar la asignación de evaluadores.">
        <Select id="project-category" value={category} onChange={(e) => { setCategory(e.target.value); setError(""); }} disabled={saving}>
          <option value="" disabled>Selecciona una categoría</option>
          {categories.map((option) => (
            <option key={option} value={option}>{option}{option === project.category ? " (actual)" : ""}</option>
          ))}
        </Select>
      </Field>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button type="submit" loading={saving} disabled={!canSave}>Guardar categoría</Button>
      </div>
    </form>
  );
}

function InfoBlock({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <dt className="font-mono text-[11px] text-muted">{label}</dt>
      <dd className="mt-1 whitespace-pre-line text-sm leading-relaxed">{text}</dd>
    </div>
  );
}
