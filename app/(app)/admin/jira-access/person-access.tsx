"use client";

import { useState, useTransition } from "react";
import type { JiraAccessPerson } from "@/server/connector-access";
import { toggleJiraAccess } from "./actions";

/**
 * One approved project's team, each with an On/Off switch for Jira
 * suggestions. The switch is saved straight away.
 */
export function PersonAccess({
  projectId,
  projectName,
  people,
}: {
  projectId: string;
  projectName: string;
  people: JiraAccessPerson[];
}) {
  const [message, setMessage] = useState<{ text: string; good: boolean }>();
  const [saving, startSaving] = useTransition();

  function toggle(person: JiraAccessPerson) {
    startSaving(async () => {
      const result = await toggleJiraAccess(
        projectId,
        person.employeeId,
        !person.on,
      );
      setMessage(
        result.ok
          ? { text: result.message, good: true }
          : { text: result.error, good: false },
      );
    });
  }

  if (people.length === 0) {
    return (
      <p className="text-sub m-0 text-sm">
        Nobody is on this project&apos;s team yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 flex list-none flex-col p-0">
        {people.map((person) => (
          <li
            key={person.employeeId}
            className="border-row-line flex items-center gap-3 border-t py-2.5 first:border-t-0"
          >
            <div className="flex min-w-0 flex-1 flex-col text-sm">
              <span className="text-ink font-semibold">{person.fullName}</span>
              <span className="text-sub text-xs">
                {person.projectRole ?? person.jobTitle}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={person.on}
              aria-label={`Jira for ${person.fullName} on ${projectName}`}
              disabled={saving}
              onClick={() => toggle(person)}
              className={`focus-ring flex-none rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-60 ${
                person.on ? "bg-ink text-background" : "bg-chip text-body"
              }`}
            >
              {person.on ? "On" : "Off"}
            </button>
          </li>
        ))}
      </ul>
      {message && (
        <p
          role="status"
          className={`m-0 text-sm ${message.good ? "text-ink" : "text-body"}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
