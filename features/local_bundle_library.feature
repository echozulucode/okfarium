@desktop
Feature: Local bundle library
  As a Desktop reader
  I want to browse selected bundles without publishing them
  So that I can work with private knowledge offline

  Scenario: Start with an empty library
    Given no bundle is selected
    When the reader opens Desktop
    Then the library explains how to add a local bundle

  Scenario: Add a local bundle
    Given Bench Notes is available on disk
    When the reader adds Bench Notes
    Then its pages are available to browse

  Scenario: Reject a folder without eligible Markdown
    Given a folder has no eligible Markdown pages
    When the reader tries to add it
    Then Desktop explains why the folder cannot be opened as a bundle

  Scenario: Refresh a bundle by reopening it
    Given a page was edited after capture
    When the reader reopens that bundle
    Then the new content replaces the earlier captured copy

  Scenario: Start a new Desktop session without remembered roots
    Given the reader has opened a bundle in a previous session
    When the reader restarts Desktop without a bundle
    Then the previous bundle is not opened automatically

  Scenario: Focus the library on a selected bundle
    Given the library contains Bench Notes and Workshop Notes
    When the reader selects Bench Notes
    Then the library shows only pages from Bench Notes
