<?php

return [
	'left' => [
		['route' => 'admin.home', 'icon' => 'mdi-home'],
		['route' => 'users.index', 'active' => 'users.*'],
		['route' => 'central.req.assets.edit', 'active' => ['central.tools.*', 'nothing.*']],
		['route' => 'central.dyn.anything.show'],
		['route' => 'no.such.route'],
		['view' => 'public.types.content'],
	],
];
