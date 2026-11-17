<?php

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class {
	public function up(): void {
		Schema::create('vendors', function (Blueprint $table) {
			$table->string('name');
		});
		$this->renameTable('vendors', 'business_partners');
		Schema::rename('business_partners', 'partners');
		Schema::table('partners', function (Blueprint $table) {
			$table->timestamps();
		});
	}

	public function down(): void {
		Schema::rename('partners', 'vendors');
	}
};
