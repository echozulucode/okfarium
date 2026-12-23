Feature: Signed desktop updates
  Scenario: The Windows desktop discovers a newer stable version
    Given OKFarium is installed with its configured update verification key
    When the application starts or I select Check for updates in About & Setup
    Then a newer stable release is advertised with its version
    And the installer is not downloaded or run until I choose Update and restart

  Scenario: An update preserves the library and local index
    Given I have saved bundles and a shared index in the installed application
    When I confirm a valid signed update
    Then Desktop and CLI/MCP are upgraded together
    And my saved bundle paths and bundle sources remain unchanged
    And the index is reused or rebuilt from those sources

  Scenario: An invalid or mismatched package is refused
    Given an update manifest advertises a newer version
    When the installer is unsigned, altered, signed by another key or signed for another version
    Then no installer runs
    And I can continue using the current build

  Scenario: No connection or no newer stable release
    When the update endpoint is unavailable or offers no newer stable release
    Then my local library remains usable
    And About & Setup reports the check result

  Scenario: Linux uses package-manager installation
    Given I use the Ubuntu DEB
    Then About & Setup explains that updates are installed through the package manager or downloaded from GitHub
    And the Windows installer is never offered
