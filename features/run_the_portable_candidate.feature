@windows
Feature: Run the portable candidate
  As a Windows user
  I want to try Desktop, CLI and MCP from an extracted package
  So that I can evaluate the same release without installing a hosted service

  Scenario: Open the fictional demo without using a private bundle
    Given the candidate is extracted on a supported Windows machine
    When the user opens the packaged demo
    Then Desktop shows Bench Notes

  Scenario: Run Desktop without a Node runtime
    Given the machine has the required WebView runtime
    When the user opens the portable candidate without Node
    Then the reader is usable offline

  Scenario: Run the console from another working folder
    Given the package is extracted under a path with spaces
    When the operator runs the packaged CLI from elsewhere
    Then the command uses the explicitly selected bundle

  Scenario: Connect to the packaged server independently of Desktop
    Given Desktop is closed
    When the client starts the packaged MCP server
    Then the client can read from the explicitly configured bundle

  Scenario: Verify the portable archive before use
    Given the portable archive and matching checksum are available
    When the user verifies the archive
    Then a matching digest identifies the expected archive contents

  Scenario: Compare views from the same captured content
    Given Desktop, CLI and MCP capture the same unchanged bundle
    When the user compares their graph snapshots
    Then the snapshots have the same content identity
