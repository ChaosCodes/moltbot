---
name: ralph
description: Convert PRDs to prd.json format for the Ralph autonomous agent system. Use when you have an existing PRD and need to convert it to Ralph's JSON format. Triggers on "convert this prd", "turn this into ralph format", "create prd.json from this", "ralph json".
---

# Ralph PRD Converter

Convert Product Requirements Documents into the structured `prd.json` format used by the Ralph autonomous agent system.

## Output Format

Generate a `prd.json` file with this structure:

```json
{
  "name": "feature-name",
  "version": "1.0.0",
  "description": "Brief description of the feature",
  "goals": [
    "Primary goal",
    "Secondary goal"
  ],
  "nonGoals": [
    "What this explicitly does not do"
  ],
  "requirements": {
    "functional": [
      {
        "id": "FR-001",
        "description": "Requirement description",
        "priority": "P0",
        "acceptanceCriteria": [
          "Criterion 1",
          "Criterion 2"
        ]
      }
    ],
    "nonFunctional": [
      {
        "id": "NFR-001",
        "category": "performance",
        "description": "Requirement description",
        "metric": "Response time < 200ms"
      }
    ]
  },
  "userStories": [
    {
      "id": "US-001",
      "persona": "developer",
      "action": "what they want to do",
      "benefit": "why they want to do it",
      "requirements": ["FR-001"]
    }
  ],
  "milestones": [
    {
      "id": "M1",
      "name": "MVP",
      "requirements": ["FR-001", "FR-002"],
      "targetDate": "2024-Q1"
    }
  ],
  "dependencies": [
    {
      "name": "dependency-name",
      "type": "external|internal",
      "description": "Why this is needed"
    }
  ],
  "risks": [
    {
      "id": "R-001",
      "description": "Risk description",
      "impact": "high|medium|low",
      "probability": "high|medium|low",
      "mitigation": "How to mitigate"
    }
  ],
  "openQuestions": [
    {
      "id": "Q-001",
      "question": "Question text",
      "owner": "who should answer",
      "status": "open|resolved",
      "resolution": null
    }
  ]
}
```

## Conversion Process

1. **Parse the PRD**: Extract all sections from the source PRD document
2. **Assign IDs**: Generate unique IDs for requirements (FR-xxx), user stories (US-xxx), risks (R-xxx), etc.
3. **Map priorities**: Convert priority language to P0/P1/P2 format
4. **Link relationships**: Connect user stories to requirements, milestones to requirements
5. **Validate**: Ensure all required fields are present

## Field Mapping

| PRD Section | prd.json Field |
|-------------|----------------|
| Overview | `description` |
| Goals | `goals` array |
| Non-Goals | `nonGoals` array |
| Functional Requirements | `requirements.functional` |
| Non-Functional Requirements | `requirements.nonFunctional` |
| User Stories | `userStories` |
| Milestones | `milestones` |
| Dependencies | `dependencies` |
| Risks | `risks` |
| Open Questions | `openQuestions` |

## Priority Mapping

- "must have", "critical", "required" -> `P0`
- "should have", "important" -> `P1`
- "nice to have", "optional" -> `P2`

## Usage

1. Provide or reference an existing PRD document
2. The converter will parse and transform it to `prd.json` format
3. Review the output for accuracy
4. Save to `prd.json` in your project root

## Validation

The generated `prd.json` must:
- Have a valid `name` (kebab-case, no spaces)
- Have at least one goal
- Have at least one functional requirement
- Have all requirement IDs be unique
- Have milestone requirements reference valid requirement IDs
