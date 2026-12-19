# Engineering Lab

A place to test a small project and publish its interactive demo from a single GitHub commit. The build runs on GitHub-hosted Linux machines. It needs no workstation, personal access token or paid model API.

[Explore the demos](https://mekala27-45.github.io/engineering-lab/) · [Check the workflow](https://github.com/mekala27-45/engineering-lab/actions/workflows/cloud.yml) · [View the deployed revision](https://mekala27-45.github.io/engineering-lab/build.json)

## What the pipeline checks

The [workflow](.github/workflows/cloud.yml) validates project metadata, runs the test scripts, builds a preview and independently reproduces the 36 crash scenarios from a pinned [StreamRecovery release](https://github.com/mekala27-45/stream-recovery/releases/tag/v0.1.0). It also checks how the pipeline handles duplicate dates, broken tests, invalid metadata and unexpected files.

A push to a `candidate/` branch or a pull request into main runs checks without deploying. After a successful main build, a fresh runner packages the catalog and static demos. Only the deployment job receives Pages publishing permissions. A final read-only job compares the resulting public files against the exact source revision.

A daily check at 2:37 p.m. New York time repeats the verification. If the live site matches the current revision, it skips deployment. If the site is stale, it can republish the passing revision. This check only operates on committed code. It does not generate projects or promote a branch.

## Add a project

Create a folder such as `projects/2027-01-15-query-replay/` on a branch called `candidate/2027-01-15-query-replay`. Use one date and one unique slug per entry. Standalone projects keep their own repositories.

| File | Contents |
| --- | --- |
| `project.json` | Four plain text fields as shown below |
| `README.md` | The problem, assumptions, commands, results and limits |
| `verify.sh` | A noninteractive test that exits with a nonzero status on failure |
| `demo/index.html` | Entry point with relative asset links, ready to serve |
| Other files | Source, tests, synthetic fixtures and reproducible results |

```json
{
  "title": "Query replay",
  "area": "Data quality",
  "summary": "Compare a query with an independent reference on late records.",
  "stack": "Python · SQLite"
}
```

The verification script runs in the project folder on Ubuntu with Python 3.12 and Node 22. It has a five-minute limit. Pin additional dependencies. Use public or synthetic fixtures only. Keep credentials, production data, private code and generated caches out of the repository. The whole repository is public. Pages copies only the contents of each demo folder, capped at 20 MiB. Files created during a test do not become part of the published site.

## Reproduce a build

From a clean checkout with Bash, Python 3.12 and Git, run the following commands.

```sh
python -m unittest -v test_pipeline
python pipeline.py verify
python pipeline.py build --commit "$(git rev-parse HEAD)"
python -m http.server 8000 --bind 127.0.0.1 --directory _site
```

For one project, use `python pipeline.py verify --only YYYY-MM-DD-slug`. The build expects a fresh output directory. Run `python check_live.py` after deployment to verify the public site. For rollback, revert the relevant change through a reviewed commit and let the workflow verify it again.

[License](LICENSE)
