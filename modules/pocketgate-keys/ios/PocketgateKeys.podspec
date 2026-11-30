Pod::Spec.new do |s|
  s.name           = 'PocketgateKeys'
  s.version        = '0.1.0'
  s.summary        = 'Hardware keyboard shortcuts for Pocketgate'
  s.description    = 'Registers UIKeyCommands at the end of the responder chain and reports them to JavaScript.'
  s.author         = 'Chris Brock LLC'
  s.homepage       = 'https://github.com/cbrock84/pocketgate'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.swift_version  = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
