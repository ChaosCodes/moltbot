---
name: prd
description: Generate a Product Requirements Document (PRD) for a new feature. Use when planning a feature, starting a new project, or when asked to create a PRD. Triggers on "create a prd", "write prd for", "plan this feature", "requirements for", "spec out".
---

# PRD Generator

Generate comprehensive Product Requirements Documents for features and projects.

## Output Format

Create a PRD with the following structure:

```markdown
# PRD: [Feature Name]

## Overview
Brief description of the feature and its purpose.

## Problem Statement
What problem does this solve? Why is it needed?

## Goals
- Primary goal
- Secondary goals
- Success metrics

## Non-Goals
What this feature explicitly will NOT do.

## User Stories
- As a [user type], I want [action] so that [benefit]

## Requirements

### Functional Requirements
1. The system shall...
2. Users must be able to...

### Non-Functional Requirements
- Performance: ...
- Security: ...
- Scalability: ...

## Technical Approach
High-level technical design and architecture considerations.

## Dependencies
- External services
- Internal systems
- Third-party libraries

## Milestones
1. Phase 1: ...
2. Phase 2: ...

## Open Questions
- Questions that need answers before implementation

## Risks
- Potential risks and mitigations
```

## Guidelines

1. **Be specific**: Avoid vague requirements. Each requirement should be testable.
2. **Prioritize**: Mark requirements as P0 (must-have), P1 (should-have), or P2 (nice-to-have).
3. **Consider edge cases**: Document how the feature handles errors and edge cases.
4. **Keep it concise**: A PRD should be comprehensive but readable. Aim for clarity over length.
5. **Include acceptance criteria**: Define what "done" looks like for each requirement.

## Interactive Process

When creating a PRD:

1. Ask clarifying questions about the feature scope
2. Identify the target users and their needs
3. Discuss technical constraints with the user
4. Draft the PRD and iterate based on feedback

If the user provides minimal information, ask about:
- Who are the target users?
- What problem does this solve?
- Are there any technical constraints?
- What does success look like?
