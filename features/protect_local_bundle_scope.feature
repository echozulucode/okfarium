@scope
Feature: Protect local bundle scope
  As a bundle owner
  I want to control what local tools read and disclose
  So that my other files and original bundle stay private

  Scenario: Refuse to read outside a captured bundle
    Given a requested document is outside the selected bundle
    When the client requests that document
    Then the server does not return its content

  Scenario: Do not include indirect files outside the bundle
    Given a bundle contains an indirect reference to a folder outside its root
    When the local tool captures the bundle
    Then the external folder's files do not appear in the capture

  Scenario: Reject ambiguous page identity in a supplied snapshot
    Given two snapshot entries differ only in path letter case
    When the operator loads the snapshot
    Then the snapshot is rejected rather than selecting either page

  Scenario: Keep selected folders unchanged
    Given Bench Notes is available as a local folder
    When the reader reviews and explores the bundle
    Then the bundle files remain unchanged

  Scenario: Treat active markup in saved graph labels as text
    Given a concept label contains active markup
    When the reader opens an exported graph
    Then the label is inert text rather than executable content

  Scenario: Keep captured content stable during a running session
    Given a selected file changes on disk after the server captures it
    When the client requests that file from the same session
    Then the original captured content is returned
