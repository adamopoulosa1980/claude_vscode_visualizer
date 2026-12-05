// "Save as Skill": writes a generalized plan as a Claude Code skill
// (<skills>/<name>/SKILL.md), in the project or in the user's personal skills.
import os from "node:os"
import path from "node:path"
import * as vscode from "vscode"
import { buildSkillMd, deriveDescription, MAX_DESCRIPTION, planBody, planTitle, slugify, validateSkillName, type SkillSource } from "./skill"

function personalSkillsDir(): string {
  const configDir = process.env.CLAUDE_CONFIG_DIR?.trim()
  return path.join(configDir && !/^[\\/]{2}/.test(configDir) ? configDir : path.join(os.homedir(), ".claude"), "skills")
}

/**
 * Save a plan as a skill. Without `plan`, uses the Markdown document in the
 * active editor (for example a generalized plan opened earlier).
 */
export async function saveAsSkill(plan?: string, source: SkillSource = {}) {
  const text = plan ?? (vscode.window.activeTextEditor?.document.languageId === "markdown" ? vscode.window.activeTextEditor.document.getText() : "")
  if (!planBody(text)) {
    void vscode.window.showInformationMessage(vscode.l10n.t("Open a generalized plan (a Markdown document) first, then run Save as Skill."))
    return
  }

  const name = await vscode.window.showInputBox({
    title: vscode.l10n.t("Save as Skill (1/3): name"),
    prompt: vscode.l10n.t("Lowercase letters, digits and hyphens; at most 64 characters. Claude Code uses it as /{0}.", "<name>"),
    value: slugify(planTitle(text)),
    ignoreFocusOut: true,
    validateInput: (v) => {
      switch (validateSkillName(v.trim())) {
        case "empty":
          return vscode.l10n.t("Enter a name.")
        case "too-long":
          return vscode.l10n.t("At most 64 characters.")
        case "invalid":
          return vscode.l10n.t("Use lowercase letters, digits and single hyphens only.")
        default:
          return undefined
      }
    },
  })
  if (name === undefined) return

  const description = await vscode.window.showInputBox({
    title: vscode.l10n.t("Save as Skill (2/3): description"),
    prompt: vscode.l10n.t("What the skill does and when to use it. Claude reads this to decide when to load the skill."),
    value: deriveDescription(text),
    ignoreFocusOut: true,
    validateInput: (v) =>
      !v.trim() ? vscode.l10n.t("Enter a description.") : v.length > MAX_DESCRIPTION ? vscode.l10n.t("At most {0} characters.", MAX_DESCRIPTION) : undefined,
  })
  if (description === undefined) return

  type Loc = vscode.QuickPickItem & { dir: string }
  const locations: Loc[] = [
    ...(vscode.workspace.workspaceFolders ?? []).map((f) => ({
      label: vscode.l10n.t("Project: {0}", f.name),
      description: path.join(f.uri.fsPath, ".claude", "skills"),
      detail: vscode.l10n.t("Shared with everyone who works on this repository (commit it)."),
      dir: path.join(f.uri.fsPath, ".claude", "skills"),
    })),
    {
      label: vscode.l10n.t("Personal"),
      description: personalSkillsDir(),
      detail: vscode.l10n.t("Available in all your projects, only on this machine."),
      dir: personalSkillsDir(),
    },
  ]
  const loc = await vscode.window.showQuickPick(locations, { title: vscode.l10n.t("Save as Skill (3/3): where"), ignoreFocusOut: true })
  if (!loc) return

  const skillName = name.trim()
  const file = vscode.Uri.file(path.join(loc.dir, skillName, "SKILL.md"))
  let exists = false
  try {
    await vscode.workspace.fs.stat(file)
    exists = true
  } catch {
    // new skill
  }
  if (exists) {
    const overwrite = vscode.l10n.t("Overwrite")
    const pick = await vscode.window.showWarningMessage(vscode.l10n.t("A skill named {0} already exists here.", skillName), { modal: true, detail: file.fsPath }, overwrite)
    if (pick !== overwrite) return
  }

  const content = buildSkillMd(skillName, description, text, { ...source, date: source.date ?? new Date().toISOString().slice(0, 10) })
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(file.fsPath)))
  await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(content))
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file), { preview: false })
  void vscode.window.showInformationMessage(
    vscode.l10n.t("Skill {0} saved. New Claude Code sessions can use it; invoke it with /{0} or let Claude pick it from its description.", skillName),
  )
}
