---
title: "Google can find the student app by name"
date: 2026-12-21
branches: [claude/project-thread-px4wfg]
commits: []
migrations: []
subsystems: ["PWA and login"]
---

Mr. Pina, 2026-12-21: "lets also add a link for our students to access the frc app from the frc team website. mainly just so they could google search it and get started", and then "that website is meant to be public facing so this would be a function reserved for student access. dont make it tedious though. minimal actions".

`index.html` had the title "Techmen · 5669" and no description, so a search result said nothing a student would recognize. It is now "Techmen App · FRC Team 5669" with a one-sentence description that says who it is for, and a canonical address. Access is unchanged: the sign-in decides who gets in. The canonical is the site root for every route because the app is one HTML file and every inner page needs a sign-in.

The team website side (a "Student app" link, and frcteam5669.com/app forwarding here) lives in the `website` repository.

Not verified: when Google picks the page up. That is Google's schedule.
