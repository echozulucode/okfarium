@cli
Feature: Automate bundle workflows
  As a CLI operator
  I want to read, validate and export bundles from local automation
  So that I can use the results without opening Desktop

  Scenario: Read original Markdown directly
    Given the operator has the exact path of a captured page
    When the operator requests raw content
    Then the command returns the original Markdown

  Scenario: Tell a failed review from a command that could not run
    Given the operator has an unavailable bundle path
    When the operator requests a command-line review
    Then the command reports an operational failure rather than a structural verdict

  Scenario: Save an interactive graph for offline review
    Given the operator has a captured bundle
    When the operator exports a standalone graph
    Then the saved graph opens without contacting an external service

  Scenario: Export a graph for comparison by another tool
    Given the operator has a captured bundle
    When the operator requests a machine-readable graph
    Then the export identifies the snapshot, pages and relationships

  Scenario: Choose the review presentation
    Given the operator has a captured bundle
    When the operator exports a human-readable review
    Then the findings can be opened independently of Desktop

  Scenario: Explore relationships from a standalone review export
    Given the operator has a captured bundle
    When the operator exports the bundle explorer
    Then the export lets the reader inspect local relationships without opening Desktop
