/**
 * The fixture status answer of the DEPLOY AND PUBLISH view: tom_deploy `tom_deploy/doc/model.md` § 11.2's example,
 * taken over unchanged (tests DSP-2 check it still equals the document's). The view shows it, marked as a fixture,
 * while no `deploykit` with `:status` is found — tom_deploy dpvsx2, "a fixture answer until deploykit exists".
 *
 * vscode-free.
 */

/* eslint-disable @typescript-eslint/naming-convention -- the answer's own keys */

/** model.md § 11.2's example answer, with `quest` (and each `start.quest`) set to `quest` when given. */
export function deployStatusFixture(quest?: string): Record<string, unknown> {
    const answer = JSON.parse(JSON.stringify(FIXTURE)) as Record<string, unknown>;
    if (!quest) { return answer; }
    const visit = (v: unknown): void => {
        if (Array.isArray(v)) { v.forEach(visit); return; }
        if (v && typeof v === 'object') {
            const o = v as Record<string, unknown>;
            if (typeof o.quest === 'string') { o.quest = quest; }
            Object.values(o).forEach(visit);
        }
    };
    visit(answer);
    return answer;
}

const FIXTURE = {
    "formatVersion": 1,
    "quest": "tom_deploy",
    "generated": "2027-02-03T14:20:00+01:00",
    "products": [
        {
            "product": "advanced_sample",
            "title": "Tom Core advanced sample",
            "configuration": {
                "location": "product-repository",
                "path": "tom_ai/core/tom_core_samples/advanced_deploy/deploy",
                "available": true
            },
            "setup": {
                "project": {
                    "state": "done",
                    "completed": "2027-01-20T10:00:00+01:00",
                    "actions": [
                        {
                            "id": "setup-project",
                            "label": "Re-run project setup",
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_setup",
                                "process": "deploy_project_setup",
                                "run": "deploy-advanced_sample"
                            }
                        }
                    ]
                },
                "common": {
                    "state": "needs-rerun",
                    "reasons": [
                        {
                            "code": "environmentAdded",
                            "message": "The environment staging has no vault yet."
                        }
                    ],
                    "actions": [
                        {
                            "id": "setup-common",
                            "label": "Run common setup",
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_setup",
                                "process": "deploy_common_setup",
                                "run": "deploy-advanced_sample"
                            }
                        }
                    ]
                }
            },
            "targets": [
                {
                    "target": "compose",
                    "kind": "compose-deployment",
                    "title": "Docker Compose deployment",
                    "area": "deployment",
                    "units": [
                        "app",
                        "auth",
                        "ops",
                        "web"
                    ],
                    "state": "ready",
                    "stale": false,
                    "reasons": [],
                    "dependsOn": [
                        "app-image",
                        "web-image",
                        "bigbeast"
                    ],
                    "last": {
                        "run": "20270203-141055-compose",
                        "action": "run-release",
                        "outcome": "succeeded",
                        "ended": "2027-02-03T14:12:40+01:00",
                        "environment": "integration",
                        "version": "1.4.0"
                    },
                    "actions": [
                        {
                            "id": "run-development",
                            "label": "Run (development)",
                            "environments": [
                                "dev-mbp"
                            ],
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_compose",
                                "process": "deploy_run_compose-deployment",
                                "run": "deploy-advanced_sample"
                            },
                            "confirmPlan": true
                        },
                        {
                            "id": "run-release",
                            "label": "Run (release)",
                            "environments": [
                                "integration",
                                "production"
                            ],
                            "releases": [
                                "1.4.0",
                                "1.3.2"
                            ],
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_compose",
                                "process": "deploy_run_compose-deployment",
                                "run": "deploy-advanced_sample"
                            },
                            "confirmPlan": true
                        },
                        {
                            "id": "rollback",
                            "label": "Rollback",
                            "environments": [
                                "integration"
                            ],
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_compose",
                                "process": "deploy_run_compose-deployment",
                                "run": "deploy-advanced_sample"
                            },
                            "confirmPlan": true
                        },
                        {
                            "id": "reconfigure",
                            "label": "Reconfigure",
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_compose",
                                "process": "deploy_setup_compose-deployment",
                                "run": "deploy-advanced_sample"
                            }
                        },
                        {
                            "id": "open-configuration",
                            "label": "Open configuration",
                            "open": {
                                "file": "tom_ai/core/tom_core_samples/advanced_deploy/deploy/targets/compose.yaml"
                            }
                        },
                        {
                            "id": "show-log",
                            "label": "Show log",
                            "open": {
                                "file": "_ai/quests/tom_deploy/deploy/advanced_sample/state/runs/20270203-141055-compose.log"
                            }
                        }
                    ]
                },
                {
                    "target": "play",
                    "kind": "google-play",
                    "title": "Google Play",
                    "area": "publishing",
                    "units": [],
                    "state": "invalid",
                    "stale": false,
                    "reasons": [
                        {
                            "code": "referenceMissing",
                            "message": "secret:tsm:publisher-publishing/play#service_account is not in the store.",
                            "field": "secrets.service_account"
                        }
                    ],
                    "dependsOn": [
                        "aab"
                    ],
                    "last": null,
                    "actions": [
                        {
                            "id": "reconfigure",
                            "label": "Reconfigure",
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_play",
                                "process": "deploy_setup_google-play",
                                "run": "deploy-advanced_sample"
                            }
                        },
                        {
                            "id": "rotate-credentials",
                            "label": "Rotate credentials",
                            "start": {
                                "quest": "tom_deploy",
                                "todo": "advanced_sample_play",
                                "process": "deploy_setup_google-play",
                                "run": "deploy-advanced_sample",
                                "variables": {
                                    "deploy-setup-scope": "credentials"
                                }
                            }
                        }
                    ]
                }
            ],
            "environments": [
                {
                    "environment": "integration",
                    "profile": "integration",
                    "target": "bigbeast",
                    "units": [
                        {
                            "unit": "app",
                            "version": "1.4.0",
                            "release": "1.4.0",
                            "at": "2027-02-03T14:12:40+01:00",
                            "by": "agent_software_engineer",
                            "health": "unknown",
                            "drift": []
                        }
                    ]
                }
            ],
            "releases": [
                {
                    "version": "1.4.0",
                    "created": "2027-02-03T13:58:10+01:00",
                    "tag": "advanced_sample-v1.4.0",
                    "deployedTo": [
                        "integration"
                    ],
                    "publishedTo": []
                }
            ],
            "actions": [
                {
                    "id": "create-release",
                    "label": "Create release",
                    "start": {
                        "quest": "tom_deploy",
                        "todo": "advanced_sample_setup",
                        "process": "deploy_release",
                        "run": "deploy-advanced_sample"
                    }
                },
                {
                    "id": "release-pipeline",
                    "label": "Release pipeline",
                    "environments": [
                        "integration",
                        "production"
                    ],
                    "releases": [
                        "1.4.0"
                    ],
                    "start": {
                        "quest": "tom_deploy",
                        "todo": "advanced_sample_setup",
                        "process": "deploy_release",
                        "run": "deploy-advanced_sample",
                        "variables": {
                            "deploy-release-mode": "pipeline"
                        }
                    },
                    "confirmPlan": true
                }
            ]
        }
    ]
} as const;
